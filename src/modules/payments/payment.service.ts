import {
  PaymentMethod,
  PaymentStatus,
  type InvoiceStatus,
} from "@/generated/prisma/client";
import { prisma, type DbClient, transaction } from "@/lib/db";
import {
  InvalidStateTransitionError,
  NotFoundError,
  ValidationError,
} from "@/lib/errors";
import { formatMoney, percentOf, roundMoney } from "@/lib/money";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { statusLabel } from "@/lib/status-badge";
import { auditActor, recordAudit, writeAuditLog } from "@/modules/audit/audit.service";
import * as clientRepo from "@/modules/clients/client.repository";
import { canManageInvoices, canReadInvoices } from "@/modules/invoices/invoice.permissions";
import * as invoiceRepo from "@/modules/invoices/invoice.repository";
import { changeInvoiceStatus } from "@/modules/invoices/invoice.service";
import {
  assertCompanyAccount,
  createAutoMovement,
  deleteLinkedMovements,
  isCompanyAccount,
  listLinkedMovements,
  readMovement,
  removeMovement,
} from "@/modules/money/money.service";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import { resolveFiscalIssuer } from "@/modules/settings/fiscal-issuer.service";
import * as paymentRepo from "./payment.repository";
import { canManagePayments } from "./payment.permissions";
import {
  changePaymentStatusSchema,
  createPaymentSchema,
  listPaymentsQuerySchema,
  markInvoicePaidWithPaymentSchema,
  receiveExpectedPaymentSchema,
  registerInvoicePaymentSchema,
  updatePaymentSchema,
} from "./payment.schema";
import type { InvoiceData } from "@/modules/invoices/invoice.types";
import type { PaginatedPayments, PaymentData } from "./payment.types";

/** Aggiorna paidAmount + stato derivato della fattura dai pagamenti received. */
async function recomputeInvoicePaid(
  invoiceId: string,
  db: DbClient = prisma,
): Promise<void> {
  const invoice = await invoiceRepo.findById(invoiceId, db);
  if (!invoice) return;
  const paid = await paymentRepo.sumReceivedForInvoice(invoiceId, db);
  // Niente stato "parzialmente pagata": una fattura è pagata solo quando saldata
  // per intero. I pagamenti parziali restano tracciati in paidAmount.
  let status: InvoiceStatus = invoice.status;
  if (paid >= invoice.totalAmount && invoice.totalAmount > 0) {
    status = "paid";
  } else if (invoice.status === "paid" || invoice.status === "partially_paid") {
    // Era pagata e ora non lo è più (es. pagamento annullato): torna a emessa.
    status = "issued";
  }
  await invoiceRepo.setPaidAmount(invoiceId, paid, status, db);
}

/** Accantonamento tasse richiesto dall'utente (dati grezzi, già validati da Zod). */
export interface TaxSetAsideInput {
  taxPercent?: number;
  taxAccountId?: string;
  includeMarcaDaBollo?: boolean;
}

/** Accantonamento già risolto: conto di destinazione, importo e causale. */
interface PlannedSetAside {
  accountId: string;
  amount: number;
  reason: string;
}

/** Dove entra un incasso ricevuto: conto, causale ed eventuale accantonamento tasse. */
interface ReceivedTarget {
  toAccountId: string;
  reason: string;
  taxSetAside: PlannedSetAside | null;
}

/**
 * Importo da accantonare per le tasse su un incasso: `taxPercent` della base,
 * che è l'incassato. Se la fattura ha la marca da bollo e non la si include,
 * dalla base si toglie la quota proporzionale del bollo
 * (`amount × (totale − bollo) / totale`): su un incasso a saldo viene
 * totale − bollo, su un acconto la sua parte, perché il bollo non è reddito
 * tassabile ma entra negli incassi in proporzione.
 */
export function computeTaxSetAside(input: {
  amount: number;
  taxPercent: number;
  invoice?: Pick<InvoiceData, "totalAmount" | "marcaDaBolloApplied" | "marcaDaBolloAmount"> | null;
  includeMarcaDaBollo?: boolean;
}): number {
  const { amount, taxPercent, invoice, includeMarcaDaBollo = false } = input;
  let base = amount;
  if (
    invoice &&
    invoice.marcaDaBolloApplied &&
    !includeMarcaDaBollo &&
    invoice.marcaDaBolloAmount > 0 &&
    invoice.totalAmount > 0
  ) {
    base = (amount * Math.max(0, invoice.totalAmount - invoice.marcaDaBolloAmount)) / invoice.totalAmount;
  }
  return percentOf(base, taxPercent);
}

/**
 * Accantonamento di un incasso, o null se non c'è nulla da spostare: senza
 * percentuale o conto, con il conto tasse uguale a quello di accredito o con
 * un importo che arrotonda a zero. Un conto tasse che non è aziendale è un
 * errore (come per il conto di accredito).
 */
async function planTaxSetAside(
  amount: number,
  creditedAccountId: string,
  invoice: InvoiceData | null,
  input: TaxSetAsideInput | undefined,
): Promise<PlannedSetAside | null> {
  const { taxPercent, taxAccountId, includeMarcaDaBollo } = input ?? {};
  if (!taxPercent || taxPercent <= 0 || !taxAccountId) return null;
  if (taxAccountId === creditedAccountId) return null;
  await assertCompanyAccount(taxAccountId);
  const setAside = computeTaxSetAside({ amount, taxPercent, invoice, includeMarcaDaBollo });
  if (setAside <= 0) return null;
  return {
    accountId: taxAccountId,
    amount: setAside,
    reason: `Accantonamento tasse ${taxPercent}% – ${invoice ? invoice.number : "incasso"}`,
  };
}

/** Conto di accredito, causale e accantonamento tasse di un incasso ricevuto. */
async function resolveReceivedTarget(
  payment: Pick<PaymentData, "invoiceId" | "amount">,
  toAccountIdOverride?: string | null,
  taxSetAside?: TaxSetAsideInput,
): Promise<ReceivedTarget> {
  let toAccountId = toAccountIdOverride ?? null;
  // Scelta esplicita (form/API): un conto personale è un errore vero e proprio.
  if (toAccountId) await assertCompanyAccount(toAccountId);
  let reason = "Pagamento ricevuto";
  let invoice: InvoiceData | null = null;

  if (payment.invoiceId) {
    invoice = await invoiceRepo.findById(payment.invoiceId);
    if (invoice) {
      reason = `Pagamento fattura ${invoice.number}`;
      if (!toAccountId) {
        const issuer = await resolveFiscalIssuer(invoice.issuedByUserId, invoice.numberingScope);
        const fallback = issuer.defaultMoneyAccountId;
        // Se il default dell'emittente (la persona o l'azienda) puntasse a un
        // conto personale, non sarebbe una scelta fatta ora per questo
        // incasso: si tratta come nessun default, non come errore.
        if (fallback && (await isCompanyAccount(fallback))) {
          toAccountId = fallback;
        }
      }
    }
  }

  if (!toAccountId) {
    throw new ValidationError(
      "Conto di accredito non configurato: seleziona un conto",
    );
  }
  return {
    toAccountId,
    reason,
    taxSetAside: await planTaxSetAside(payment.amount, toAccountId, invoice, taxSetAside),
  };
}

/**
 * Movimento in entrata + eventuale accantonamento tasse + aggancio al
 * pagamento + ricalcolo del pagato della fattura. L'accantonamento è un
 * trasferimento dal conto di accredito al conto tasse, agganciato al
 * pagamento (`paymentId`): archiviare l'incasso toglie anche lui.
 */
async function bookReceived(
  actor: AuthUser,
  payment: PaymentData,
  target: ReceivedTarget,
  tx: DbClient,
): Promise<void> {
  const movement = await createAutoMovement(
    actor,
    {
      fromAccountId: null,
      toAccountId: target.toAccountId,
      amount: payment.amount,
      paymentId: payment.id,
      invoiceId: payment.invoiceId,
      clientId: payment.clientId,
      reason: target.reason,
    },
    tx,
  );
  if (target.taxSetAside) {
    await createAutoMovement(
      actor,
      {
        fromAccountId: target.toAccountId,
        toAccountId: target.taxSetAside.accountId,
        amount: target.taxSetAside.amount,
        paymentId: payment.id,
        invoiceId: payment.invoiceId,
        clientId: payment.clientId,
        reason: target.taxSetAside.reason,
      },
      tx,
    );
  }
  await paymentRepo.setMovementId(payment.id, movement.id, tx);
  if (payment.invoiceId) await recomputeInvoicePaid(payment.invoiceId, tx);
}

async function recordReceivedTimeline(actor: AuthUser, payment: PaymentData): Promise<void> {
  await recordTimelineEvent({
    entityType: "Payment",
    entityId: payment.id,
    clientId: payment.clientId,
    type: "payment_received",
    title: `Pagamento ricevuto: ${formatMoney(payment.amount)}`,
    createdById: actor.id,
  });
}

/** Crea i movimenti automatici (entrata ed eventuale accantonamento) quando un pagamento è received. */
async function handleReceived(
  actor: AuthUser,
  payment: PaymentData,
  target: ReceivedTarget,
): Promise<void> {
  if (payment.moneyMovementId) return; // già generato

  // Movimenti + aggancio al pagamento + ricalcolo saldo fattura in un'unica
  // transazione: un crash a metà lascerebbe altrimenti saldi incoerenti.
  await transaction((tx) => bookReceived(actor, payment, target, tx));

  // ponytail: timeline/notifiche best-effort fuori dalla tx — l'integrità riguarda solo i dati economici
  await recordReceivedTimeline(actor, payment);
}

/** Descrizione dell'accantonamento per l'audit del pagamento. */
function setAsideAudit(target: ReceivedTarget): { taxSetAside: { accountId: string; amount: number } } | undefined {
  return target.taxSetAside
    ? { taxSetAside: { accountId: target.taxSetAside.accountId, amount: target.taxSetAside.amount } }
    : undefined;
}

export async function listPayments(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedPayments> {
  requirePermission(canManagePayments(actor), "Solo owner/admin");
  return paymentRepo.list(listPaymentsQuerySchema.parse(query ?? {}));
}

export async function getPaymentsTotal(
  actor: AuthUser,
  query: unknown,
): Promise<number> {
  requirePermission(canManagePayments(actor), "Solo owner/admin");
  return paymentRepo.sumAmount(listPaymentsQuerySchema.parse(query ?? {}));
}

export async function getPayment(
  actor: AuthUser,
  id: string,
): Promise<PaymentData> {
  requirePermission(canManagePayments(actor), "Solo owner/admin");
  const payment = await paymentRepo.findById(id);
  if (!payment) throw new NotFoundError("Pagamento non trovato");
  return payment;
}

export async function createPayment(
  actor: AuthUser,
  input: unknown,
): Promise<PaymentData> {
  requirePermission(canManagePayments(actor), "Solo owner/admin");
  const data = createPaymentSchema.parse(input);
  if (!(await clientRepo.exists(data.clientId))) {
    throw new NotFoundError("Cliente non trovato");
  }

  // Conto di accredito e accantonamento si risolvono (e validano) PRIMA di
  // scrivere: un conto sbagliato non deve lasciare un incasso ricevuto senza
  // movimento, che al secondo tentativo diventerebbe un doppione.
  const target =
    data.status === PaymentStatus.received
      ? await resolveReceivedTarget(
          { invoiceId: data.invoiceId ?? null, amount: data.amount },
          data.toAccountId,
          data,
        )
      : null;

  const payment = await paymentRepo.create({
    clientId: data.clientId,
    invoiceId: data.invoiceId,
    projectId: data.projectId,
    amount: data.amount,
    method: data.method,
    status: data.status,
    paymentDate: data.paymentDate,
    expectedDate: data.expectedDate,
    notes: data.notes,
    createdById: actor.id,
  });
  await writeAuditLog({
    userId: actor.id,
    action: "payment.created",
    entityType: "Payment",
    entityId: payment.id,
    after: {
      amount: payment.amount,
      status: payment.status,
      ...(target ? setAsideAudit(target) : {}),
    },
  });

  if (target) await handleReceived(actor, payment, target);
  return (await paymentRepo.findById(payment.id))!;
}

/** Tolleranza sul residuo: totale e pagato sono somme di Decimal(12,2). */
const CENT_TOLERANCE = 0.005;

/**
 * Registra un incasso (acconto o saldo) su una fattura, dalla sua scheda.
 * L'incasso nasce ricevuto: `createPayment` crea il movimento in entrata e
 * ricalcola il pagato, che porta la fattura a «Pagata» quando raggiunge il
 * totale. Una fattura pagata o annullata non riceve altri incassi, e
 * l'importo non può superare il residuo: una pagina rimasta aperta o due
 * persone sullo stesso saldo non devono generare un incasso (e un movimento)
 * in più.
 */
export async function registerInvoicePayment(
  actor: AuthUser,
  invoiceId: string,
  input: unknown,
): Promise<PaymentData> {
  requirePermission(canManagePayments(actor), "Solo owner/admin");
  requirePermission(canReadInvoices(actor), "Solo owner/admin");
  const data = registerInvoicePaymentSchema.parse(input);
  const invoice = await invoiceRepo.findById(invoiceId);
  if (!invoice) throw new NotFoundError("Fattura non trovata");
  if (invoice.status === "paid" || invoice.status === "cancelled") {
    throw new InvalidStateTransitionError(
      `Una fattura ${statusLabel("invoice", invoice.status).toLowerCase()} non riceve altri incassi`,
    );
  }
  const residual = invoice.totalAmount - invoice.paidAmount;
  if (data.amount > residual + CENT_TOLERANCE) {
    throw new ValidationError(
      `L'importo supera quanto resta da incassare (${formatMoney(Math.max(0, residual))})`,
    );
  }

  return createPayment(actor, {
    clientId: invoice.clientId,
    invoiceId: invoice.id,
    projectId: invoice.projectId ?? undefined,
    amount: data.amount,
    method: data.method,
    status: PaymentStatus.received,
    paymentDate: data.paymentDate ?? new Date(),
    toAccountId: data.toAccountId,
    notes: data.notes,
    taxPercent: data.taxPercent,
    taxAccountId: data.taxAccountId,
    includeMarcaDaBollo: data.includeMarcaDaBollo,
  });
}

/**
 * «Segna come pagata» dalla scheda fattura: la fattura diventa pagata e, con
 * `createPayment` e un conto di accredito, si registra l'incasso del residuo
 * (alla data di oggi) con il suo movimento e l'eventuale accantonamento tasse,
 * creati dalla stessa logica degli altri incassi.
 *
 * Conti e permessi si verificano prima di toccare la fattura: se l'incasso non
 * può essere registrato, la fattura non resta «Pagata» senza incasso. Lo stato
 * cambia per primo (con il suo audit `invoice.status_changed`) e l'incasso
 * dopo: il ricalcolo del pagato non scrive quell'audit.
 */
export async function markInvoicePaidWithPayment(
  actor: AuthUser,
  invoiceId: string,
  input: unknown,
): Promise<PaymentData | null> {
  requirePermission(canManageInvoices(actor), "Solo owner/admin");
  const data = markInvoicePaidWithPaymentSchema.parse(input);
  const invoice = await invoiceRepo.findById(invoiceId);
  if (!invoice) throw new NotFoundError("Fattura non trovata");

  const residual = roundMoney(invoice.totalAmount - invoice.paidAmount);
  const collect = data.createPayment && !!data.toAccountId && residual > 0;
  if (collect) {
    requirePermission(canManagePayments(actor), "Solo owner/admin");
    await resolveReceivedTarget({ invoiceId: invoice.id, amount: residual }, data.toAccountId, data);
  }

  await changeInvoiceStatus(actor, invoiceId, { status: "paid" });
  if (!collect) return null;

  return createPayment(actor, {
    clientId: invoice.clientId,
    invoiceId: invoice.id,
    projectId: invoice.projectId ?? undefined,
    amount: residual,
    method: PaymentMethod.bank_transfer,
    status: PaymentStatus.received,
    paymentDate: new Date(),
    toAccountId: data.toAccountId,
    taxPercent: data.taxPercent,
    taxAccountId: data.taxAccountId,
    includeMarcaDaBollo: data.includeMarcaDaBollo,
  });
}

/**
 * Conferma un incasso atteso: diventa ricevuto alla data indicata, entra sul
 * conto con il suo movimento e aggiorna il pagato della fattura collegata.
 * È lo stesso incasso che cambia stato — non se ne crea un altro accanto,
 * così le previsioni non contano due volte gli stessi soldi.
 *
 * Tutto ciò che può fallire per un dato sbagliato (stato, fattura, residuo,
 * conto) si verifica prima di scrivere; poi stato, movimento e ricalcolo
 * stanno in un'unica transazione, con lo stato cambiato solo se l'incasso è
 * ancora atteso (due conferme insieme non fanno due movimenti).
 */
export async function receiveExpectedPayment(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<PaymentData> {
  requirePermission(canManagePayments(actor), "Solo owner/admin");
  const data = receiveExpectedPaymentSchema.parse(input);
  const existing = await paymentRepo.findById(id);
  if (!existing) throw new NotFoundError("Incasso non trovato");
  if (existing.status !== PaymentStatus.expected) {
    throw new InvalidStateTransitionError("Solo un incasso atteso si può segnare come ricevuto");
  }

  if (existing.invoiceId) {
    const invoice = await invoiceRepo.findById(existing.invoiceId);
    if (invoice && (invoice.status === "paid" || invoice.status === "cancelled")) {
      throw new InvalidStateTransitionError(
        `La fattura ${invoice.number} è ${statusLabel("invoice", invoice.status).toLowerCase()}: se l'incasso è già stato registrato, archivia quello atteso`,
      );
    }
    if (invoice && existing.amount > invoice.totalAmount - invoice.paidAmount + CENT_TOLERANCE) {
      throw new ValidationError(
        `L'incasso supera quanto resta da incassare sulla fattura (${formatMoney(Math.max(0, invoice.totalAmount - invoice.paidAmount))}): se il saldo è già stato registrato, archivia quello atteso`,
      );
    }
  }

  const target = await resolveReceivedTarget(existing, data.toAccountId, data);
  const paymentDate = data.paymentDate ?? new Date();
  await transaction(async (tx) => {
    await paymentRepo.markExpectedReceived(id, { paymentDate, updatedById: actor.id }, tx);
    await bookReceived(actor, existing, target, tx);
  });
  await writeAuditLog({
    userId: actor.id,
    action: "payment.updated",
    entityType: "Payment",
    entityId: id,
    before: { status: existing.status },
    after: {
      status: PaymentStatus.received,
      paymentDate: paymentDate.toISOString(),
      toAccountId: target.toAccountId,
      ...setAsideAudit(target),
    },
  });
  await recordReceivedTimeline(actor, existing);
  return (await paymentRepo.findById(id))!;
}

export async function changePaymentStatus(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<PaymentData> {
  requirePermission(canManagePayments(actor), "Solo owner/admin");
  const existing = await paymentRepo.findById(id);
  if (!existing) throw new NotFoundError("Pagamento non trovato");
  const { status, toAccountId } = changePaymentStatusSchema.parse(input);

  await paymentRepo.update(id, { status, updatedById: actor.id });
  await writeAuditLog({
    userId: actor.id,
    action: "payment.updated",
    entityType: "Payment",
    entityId: id,
    before: { status: existing.status },
    after: { status },
  });

  if (
    status === PaymentStatus.received &&
    existing.status !== PaymentStatus.received
  ) {
    const updated = await paymentRepo.findById(id);
    if (updated && !updated.moneyMovementId) {
      await handleReceived(actor, updated, await resolveReceivedTarget(updated, toAccountId));
    }
  } else if (status !== existing.status) {
    await recordTimelineEvent({
      entityType: "Payment",
      entityId: id,
      clientId: existing.clientId,
      type: "payment_status_changed",
      title: `Pagamento: stato ${statusLabel("payment", existing.status)} → ${statusLabel("payment", status)}`,
      createdById: actor.id,
    });
  }
  return (await paymentRepo.findById(id))!;
}

/**
 * Aggiorna un incasso (cliente, metodo, data, descrizione, importo). Se cambia
 * l'importo di un incasso già ricevuto, il movimento generato viene sostituito
 * (cancellato e ricreato col nuovo importo) per mantenere i saldi coerenti
 * senza modificare movimenti storici. Il conto non è modificabile qui.
 */
export async function updatePayment(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<PaymentData> {
  requirePermission(canManagePayments(actor), "Solo owner/admin");
  const existing = await paymentRepo.findById(id);
  if (!existing) throw new NotFoundError("Pagamento non trovato");
  const data = updatePaymentSchema.parse(input);

  if (data.clientId && data.clientId !== existing.clientId) {
    if (!(await clientRepo.exists(data.clientId))) {
      throw new NotFoundError("Cliente non trovato");
    }
  }

  await paymentRepo.update(
    id,
    {
      ...(data.clientId !== undefined ? { clientId: data.clientId } : {}),
      ...(data.method !== undefined ? { method: data.method } : {}),
      ...(data.paymentDate !== undefined
        ? { paymentDate: data.paymentDate ?? null }
        : {}),
      ...(data.expectedDate !== undefined
        ? { expectedDate: data.expectedDate ?? null }
        : {}),
      ...(data.notes !== undefined ? { notes: data.notes ?? null } : {}),
      ...(data.amount !== undefined ? { amount: data.amount } : {}),
      updatedById: actor.id,
    },
    data.expectedUpdatedAt,
  );
  await writeAuditLog({
    userId: actor.id,
    action: "payment.updated",
    entityType: "Payment",
    entityId: id,
    before: { amount: existing.amount },
    after: data.amount !== undefined ? { amount: data.amount } : undefined,
  });

  // Importo cambiato su un incasso ricevuto: sostituisci il movimento generato
  // (cancella + ricrea + ricalcola fattura) in un'unica transazione — è il
  // punto più delicato: un crash a metà perderebbe il movimento e
  // corromperebbe i saldi.
  let movementReplaced = false;
  if (
    data.amount !== undefined &&
    data.amount !== existing.amount &&
    existing.moneyMovementId
  ) {
    // Letture e cancellazione senza canManageMoney: chi gestisce gli incassi
    // ma non i soldi non deve fermarsi a metà, a incasso già aggiornato.
    const old = await readMovement(existing.moneyMovementId);
    if (old?.toAccountId) {
      const amount = data.amount;
      const movementId = existing.moneyMovementId;
      const toAccountId = old.toAccountId;
      const reason = old.reason ?? "Pagamento ricevuto";
      await transaction(async (tx) => {
        // Gli accantonamenti dell'incasso (trasferimenti dal conto di accredito
        // verso altri conti, agganciati al pagamento) seguono l'importo:
        // restano in proporzione, altrimenti con un incasso modificato
        // accantonerebbero la quota del vecchio importo.
        const setAsides = (await listLinkedMovements({ paymentId: id }, tx)).filter(
          (m) => m.id !== movementId && m.fromAccountId === toAccountId && m.toAccountId,
        );
        await removeMovement(actor, movementId, tx);
        for (const m of setAsides) await removeMovement(actor, m.id, tx);
        const movement = await createAutoMovement(
          actor,
          {
            fromAccountId: null,
            toAccountId,
            amount,
            paymentId: id,
            invoiceId: existing.invoiceId,
            clientId: existing.clientId,
            reason,
          },
          tx,
        );
        for (const m of setAsides) {
          const rescaled = roundMoney((m.amount * amount) / existing.amount);
          if (rescaled <= 0) continue;
          await createAutoMovement(
            actor,
            {
              fromAccountId: m.fromAccountId,
              toAccountId: m.toAccountId,
              amount: rescaled,
              paymentId: id,
              invoiceId: m.invoiceId,
              clientId: m.clientId,
              projectId: m.projectId,
              reason: m.reason ?? undefined,
            },
            tx,
          );
        }
        await paymentRepo.setMovementId(id, movement.id, tx);
        if (existing.invoiceId) await recomputeInvoicePaid(existing.invoiceId, tx);
      });
      movementReplaced = true;
    }
  }
  if (!movementReplaced && data.amount !== undefined && existing.invoiceId) {
    await recomputeInvoicePaid(existing.invoiceId);
  }

  return (await paymentRepo.findById(id))!;
}

export async function archivePayment(
  actor: AuthUser,
  id: string,
): Promise<void> {
  requirePermission(canManagePayments(actor), "Solo owner/admin");
  const existing = await paymentRepo.findById(id);
  if (!existing) throw new NotFoundError("Pagamento non trovato");
  // Incasso, movimenti, fattura e audit in un'unica transazione: archiviare
  // l'incasso senza togliere l'entrata lascerebbe il saldo derivato gonfiato.
  // Si rimuovono TUTTI i movimenti con `paymentId` (non solo
  // `moneyMovementId`: ci sono anche quelli collegati solo dal lato del
  // movimento, es. gli accantonamenti fiscali), senza `canManageMoney`
  // (vedi deleteLinkedMovements): sono una conseguenza dell'incasso.
  await transaction(async (tx) => {
    await paymentRepo.softDelete(id, tx);
    const removedMovementIds = await deleteLinkedMovements(
      actor,
      { paymentId: id },
      { movementId: existing.moneyMovementId },
      tx,
    );
    if (existing.invoiceId) await recomputeInvoicePaid(existing.invoiceId, tx);
    await recordAudit(
      {
        ...auditActor(actor),
        action: "payment.deleted",
        entityType: "Payment",
        entityId: id,
        before: {
          amount: existing.amount,
          currency: existing.currency,
          invoiceId: existing.invoiceId,
          status: existing.status,
          moneyMovementId: existing.moneyMovementId,
        },
        after: { removedMovementIds },
      },
      tx,
    );
  });
}
