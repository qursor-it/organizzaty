import { MoneyAccountType, PersonalInvoiceStatus } from "@/generated/prisma/client";
import { dayKeyInTz, wallTimeToUtc } from "@/lib/datetime";
import { type DbClient, transaction } from "@/lib/db";
import {
  ConflictError,
  InvalidStateTransitionError,
  NotFoundError,
} from "@/lib/errors";
import { percentOf, roundMoney, sumMoney } from "@/lib/money";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { recordAudit, writeAuditLog } from "@/modules/audit/audit.service";
import type { AuditAction } from "@/modules/audit/audit.types";
import { hasModuleAccess } from "@/lib/permissions";
import * as moneyRepo from "@/modules/money/money.repository";
import * as moneyService from "@/modules/money/money.service";
import { getSettings } from "@/modules/settings/settings.service";
import * as repo from "./personal-finance.repository";
import type { AccountSlots } from "./personal-finance.repository";
import {
  canPickAccount,
  canPickCompanyAccount,
  canPickPersonalAccount,
  canUsePersonalFinance,
} from "./personal-finance.permissions";
import {
  createPersonalClientSchema,
  createPersonalInvoiceSchema,
  createPersonalTaxPaymentSchema,
  personalFinanceQuerySchema,
  setPersonalInvoiceStatusSchema,
  updatePersonalAccountsSchema,
  updatePersonalClientSchema,
  updatePersonalInvoiceSchema,
  updateTaxRatesSchema,
} from "./personal-finance.schema";
import type {
  CompanyPaymentRow,
  MonthlyCollected,
  PersonalAccountsView,
  PersonalClientData,
  PersonalFinanceOverview,
  PersonalInvoiceData,
  PersonalTaxPaymentData,
  SelectedAccount,
} from "./personal-finance.types";

/**
 * Service della finanza personale. Ogni funzione opera ESCLUSIVAMENTE sui dati
 * di actor.id (privacy vera: il repository filtra su userId, qui si passa
 * sempre actor.id — mai un id arbitrario). Gli audit vengono registrati SENZA
 * payload before/after: l'audit log è leggibile dall'owner e non deve
 * esporre importi o contenuti personali.
 */

/** Transizioni consentite per lo stato fattura personale. */
export const PERSONAL_INVOICE_TRANSITIONS: Record<
  PersonalInvoiceStatus,
  PersonalInvoiceStatus[]
> = {
  issued: [PersonalInvoiceStatus.paid, PersonalInvoiceStatus.cancelled],
  paid: [PersonalInvoiceStatus.issued, PersonalInvoiceStatus.cancelled],
  cancelled: [PersonalInvoiceStatus.issued],
};

/** Movimento (solo i campi che servono a nettare) collegato a una fattura personale. */
interface MovementForNet {
  fromAccountId: string | null;
  toAccountId: string | null;
  amount: number;
  reason: string | null;
  createdAt: Date;
}

/** Movimento di storno da creare per azzerare un flusso netto. */
export interface ReversalPair {
  reverseFrom: string | null;
  reverseTo: string | null;
  amount: number;
  reason: string | null;
}

/**
 * Flusso netto rimasto, per ogni coppia di conti (non ordinata — null incluso
 * per "nessun conto"), fra TUTTI i movimenti collegati a una fattura, con il
 * movimento che lo azzera. Nettare l'intera storia — non solo l'ultimo giro —
 * evita di dover marcare i movimenti già stornati: dopo più cicli
 * incassa/riporta a emessa resta sempre e solo il delta vero, e i movimenti
 * storici non vengono mai toccati (CLAUDE.md: mai modificare i movimenti,
 * solo movimenti di rettifica).
 */
export function computeReversalPairs(movements: MovementForNet[]): ReversalPair[] {
  const pairs = new Map<string, { a: string | null; b: string | null; net: number }>();
  for (const m of movements) {
    // Ordine canonico della coppia (null, che rappresenta "nessun conto",
    // ordina primo): così un movimento e il suo storno — stesso importo,
    // from/to scambiati — cadono sempre sulla stessa chiave.
    const forward = (m.fromAccountId ?? "") <= (m.toAccountId ?? "");
    const a = forward ? m.fromAccountId : m.toAccountId;
    const b = forward ? m.toAccountId : m.fromAccountId;
    const key = `${a ?? "∅"}|${b ?? "∅"}`;
    const entry = pairs.get(key) ?? { a, b, net: 0 };
    entry.net = roundMoney(entry.net + (forward ? m.amount : -m.amount));
    pairs.set(key, entry);
  }
  const result: ReversalPair[] = [];
  for (const { a, b, net } of pairs.values()) {
    if (net === 0) continue;
    const netFrom = net > 0 ? a : b;
    const netTo = net > 0 ? b : a;
    // Reason dell'ultimo movimento ancora "in piedi" in questa direzione —
    // solo per etichettare lo storno, non influisce sul calcolo.
    const last = movements
      .filter((m) => m.fromAccountId === netFrom && m.toAccountId === netTo)
      .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())[0];
    result.push({
      reverseFrom: netTo,
      reverseTo: netFrom,
      amount: Math.abs(net),
      reason: last?.reason ?? null,
    });
  }
  return result;
}

/** Audit minimale (senza payload) dentro la stessa transazione dell'operazione. */
function withAudit<T extends { id: string }>(
  actor: AuthUser,
  action: AuditAction,
  entityType: string,
  write: (tx: DbClient) => Promise<T>,
): Promise<T> {
  return transaction(async (tx) => {
    const result = await write(tx);
    await recordAudit(
      { userId: actor.id, action, entityType, entityId: result.id },
      tx,
    );
    return result;
  });
}

/**
 * Suggerisce il prossimo numero di fattura dall'ultimo usato: incrementa il
 * gruppo di cifre della SEQUENZA preservando il padding — cioè l'ultimo gruppo
 * che non sembra un anno ("003/2026" → "004/2026", "FT-12" → "FT-13",
 * "2026-07" → "2026-08"). Se ci sono solo gruppi-anno, incrementa l'ultimo.
 * Senza precedenti: "1/<anno>". È solo un suggerimento, sempre modificabile.
 */
export function suggestNextNumber(latest: string | null, year: number): string {
  if (!latest) return `1/${year}`;
  const groups = [...latest.matchAll(/\d+/g)];
  if (groups.length === 0) return `1/${year}`;
  const isYearLike = (s: string) => /^(19|20)\d{2}$/.test(s);
  const target =
    [...groups].reverse().find((m) => !isYearLike(m[0])) ??
    groups[groups.length - 1];
  const digits = target[0];
  const start = target.index;
  const next = String(Number(digits) + 1).padStart(digits.length, "0");
  return `${latest.slice(0, start)}${next}${latest.slice(start + digits.length)}`;
}

/** Finestra UTC dell'anno fiscale (1 gen → 1 gen successivo, ora di Roma). */
function yearWindow(year: number): { from: Date; to: Date } {
  return {
    from: wallTimeToUtc(`${year}-01-01T00:00`),
    to: wallTimeToUtc(`${year + 1}-01-01T00:00`),
  };
}

/** Mese (0-11) di una data nel fuso Roma. */
function romeMonth(date: Date): number {
  return Number(dayKeyInTz(date).slice(5, 7)) - 1;
}

/**
 * Saldo di un conto scelto: visibile solo se il conto è ancora selezionabile
 * dall'utente (suo, o accesso money) — se nel frattempo il conto è stato
 * riassegnato, il nome resta ma il saldo si oscura.
 */
async function selectedAccount(
  actor: AuthUser,
  accountId: string | null,
): Promise<SelectedAccount | null> {
  if (!accountId) return null;
  const account = await repo.accountWithBalance(accountId);
  if (!account) return null;
  return canPickAccount(actor, account) ? account : { ...account, balance: null };
}

/** Vista conti completa (selezionabili + i 4 slot coi saldi) per l'overview. */
async function loadAccountsView(
  actor: AuthUser,
  slots?: AccountSlots,
): Promise<PersonalAccountsView> {
  const [pickable, chosen] = await Promise.all([
    repo.listPickableAccounts(actor.id, hasModuleAccess(actor, "money", "read")),
    slots ?? repo.getPersonalAccounts(actor.id),
  ]);
  const [personalMain, personalTax, companyMain, companyTax] = await Promise.all([
    selectedAccount(actor, chosen.personalMainAccountId),
    selectedAccount(actor, chosen.personalTaxAccountId),
    selectedAccount(actor, chosen.companyMainAccountId),
    selectedAccount(actor, chosen.companyTaxAccountId),
  ]);
  return { pickable, personalMain, personalTax, companyMain, companyTax };
}

export async function getPersonalFinanceOverview(
  actor: AuthUser,
  query: unknown,
): Promise<PersonalFinanceOverview> {
  requirePermission(canUsePersonalFinance(actor));
  const parsed = personalFinanceQuerySchema.parse(query ?? {});
  const year = parsed.year ?? Number(dayKeyInTz(new Date()).slice(0, 4));
  const { from, to } = yearWindow(year);
  const slots = await repo.getPersonalAccounts(actor.id);
  // In modalità azienda le fatture sono dell'azienda, non di chi incassa:
  // gli incassi sul conto aziendale non entrano nei numeri della persona.
  const companyIncomeEnabled = (await getSettings()).invoicingMode === "professionista";

  const [
    rates,
    invoices,
    paidInYear,
    taxPayments,
    companyPayments,
    clients,
    latestNumber,
    accounts,
  ] = await Promise.all([
    repo.getTaxRates(actor.id),
    repo.listInvoicesByIssueDate(actor.id, from, to),
    repo.listInvoicesPaidBetween(actor.id, from, to),
    repo.listTaxPaymentsBetween(actor.id, from, to),
    companyIncomeEnabled
      ? repo.listCompanyPaymentsCollectedBetween(slots.companyMainAccountId, from, to)
      : Promise.resolve([] as CompanyPaymentRow[]),
    repo.listClients(actor.id),
    repo.latestInvoiceNumber(actor.id),
    loadAccountsView(actor, slots),
  ]);
  // Seconda ondata: nomi dei soli clienti non coperti dalla lista già
  // caricata (soft-deleted referenziati da vecchie fatture) — di norma zero
  // query aggiuntive.
  const clientNames = new Map(clients.map((c) => [c.id, c.name]));
  const missingClientIds = [
    ...new Set(invoices.map((i) => i.personalClientId)),
  ].filter((id) => !clientNames.has(id));
  const missingNames =
    missingClientIds.length > 0
      ? await repo.clientNamesByIds(actor.id, missingClientIds)
      : new Map<string, string>();
  for (const [id, name] of missingNames) clientNames.set(id, name);

  const invoicedPersonal = sumMoney(
    invoices
      .filter((i) => i.status !== PersonalInvoiceStatus.cancelled)
      .map((i) => i.amount),
  );
  const collectedPersonal = sumMoney(paidInYear.map((i) => i.amount));
  const collectedCompany = sumMoney(companyPayments.map((p) => p.amount));

  // Accantonamento personale: percentuale PER FATTURA (quella scelta
  // all'incasso, o il default dell'epoca), non un'unica aliquota sul totale —
  // fatture incassate con percentuali diverse danno un accantonamento diverso.
  const personalTaxAccrued = sumMoney(
    paidInYear.map((i) => percentOf(i.amount, i.taxPercent ?? rates.personalTaxRate ?? 0)),
  );
  const taxAccrued = roundMoney(
    personalTaxAccrued + percentOf(collectedCompany, rates.companyTaxRate ?? 0),
  );
  const taxPaid = sumMoney(taxPayments.map((p) => p.amount));

  const monthly: MonthlyCollected[] = Array.from({ length: 12 }, (_, month) => ({
    month,
    personal: 0,
    company: 0,
  }));
  for (const inv of paidInYear) {
    if (inv.paidAt) {
      const m = monthly[romeMonth(inv.paidAt)];
      m.personal = roundMoney(m.personal + inv.amount);
    }
  }
  for (const p of companyPayments) {
    const m = monthly[romeMonth(p.paymentDate)];
    m.company = roundMoney(m.company + p.amount);
  }

  return {
    year,
    rates,
    stats: {
      invoiced: invoicedPersonal,
      collected: roundMoney(collectedPersonal + collectedCompany),
      collectedPersonal,
      collectedCompany,
      taxAccrued,
      taxPaid,
      taxDue: roundMoney(taxAccrued - taxPaid),
      net: roundMoney(collectedPersonal + collectedCompany - taxAccrued),
    },
    monthly,
    invoices: invoices.map((i) => ({
      ...i,
      clientName: clientNames.get(i.personalClientId) ?? null,
    })),
    companyPayments,
    companyIncomeEnabled,
    taxPayments,
    clients,
    suggestedNumber: suggestNextNumber(latestNumber, year),
    accounts,
  };
}

/**
 * Sceglie/azzera i 2 slot conto AZIENDALI (solo conti senza owner, con
 * accesso ai soldi). I personali si creano da soli: `ensurePersonalAccounts`.
 */
export async function updatePersonalAccounts(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canUsePersonalFinance(actor));
  const parsed = updatePersonalAccountsSchema.parse(input);
  if (Object.values(parsed).every((v) => v === undefined)) return;

  const checks: Array<
    [string | null | undefined, (actor: AuthUser, account: { ownerUserId: string | null }) => boolean]
  > = [
    [parsed.companyMainAccountId, canPickCompanyAccount],
    [parsed.companyTaxAccountId, canPickCompanyAccount],
  ];
  for (const [id, allowed] of checks) {
    if (!id) continue;
    const account = await repo.findAccountById(id);
    if (!account || !account.isActive || !allowed(actor, account)) {
      throw new NotFoundError("Conto non trovato o non selezionabile");
    }
  }
  await withAudit(actor, "personal_finance.accounts_updated", "UserProfile", async (tx) => {
    await repo.setPersonalAccounts(actor.id, parsed, tx);
    return { id: actor.id };
  });
}

/**
 * Crea i conti PERSONALI mancanti (MoneyAccount founder_wallet con ownerUserId
 * = actor.id) e li assegna agli slot vuoti o non più validi (conto eliminato,
 * disattivato o non proprio); slot validi e aziendali non si toccano. Idempotente. Audit come `createAccount` del modulo money
 * (con payload) + `accounts_updated` per la scrittura degli slot.
 */
export async function ensurePersonalAccounts(actor: AuthUser): Promise<void> {
  requirePermission(canUsePersonalFinance(actor));
  const slots = await repo.getPersonalAccounts(actor.id);
  // Uno slot che punta a un conto eliminato, disattivato o non proprio vale come
  // vuoto: altrimenti la select "Conto di accredito" resta senza opzioni.
  const isUsable = async (id: string | null) => {
    if (!id) return false;
    const account = await repo.findAccountById(id);
    return !!account && account.isActive && canPickPersonalAccount(actor, account);
  };
  const candidates = [
    ["personalMainAccountId", "Conto personale"],
    ["personalTaxAccountId", "Conto tasse personale"],
  ] as const;
  const usable = await Promise.all(candidates.map(([key]) => isUsable(slots[key])));
  const missing = candidates.filter((_, i) => !usable[i]);
  if (missing.length === 0) return;

  // ponytail: nessun lock — due prime visite simultanee possono creare conti doppi (l'ultima scrittura vince sugli slot); advisory lock se capita davvero.
  const patch: Partial<AccountSlots> = {};
  for (const [key, name] of missing) {
    const account = await moneyRepo.createAccount({
      name,
      type: MoneyAccountType.founder_wallet,
      initialBalance: 0,
      isActive: true,
      ownerUserId: actor.id,
    });
    await writeAuditLog({
      userId: actor.id,
      action: "personal_account.created",
      entityType: "MoneyAccount",
      entityId: account.id,
      after: account,
    });
    patch[key] = account.id;
  }
  await withAudit(actor, "personal_finance.accounts_updated", "UserProfile", async (tx) => {
    await repo.setPersonalAccounts(actor.id, patch, tx);
    return { id: actor.id };
  });
}

/* ── Clienti personali ── */

export async function createPersonalClient(
  actor: AuthUser,
  input: unknown,
): Promise<PersonalClientData> {
  requirePermission(canUsePersonalFinance(actor));
  const data = createPersonalClientSchema.parse(input);
  return withAudit(actor, "personal_client.created", "PersonalClient", (tx) =>
    repo.createClient(
      actor.id,
      {
        name: data.name,
        vatOrTaxCode: data.vatOrTaxCode ?? null,
        email: data.email ?? null,
        notes: data.notes ?? null,
      },
      tx,
    ),
  );
}

export async function updatePersonalClient(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<void> {
  requirePermission(canUsePersonalFinance(actor));
  const data = updatePersonalClientSchema.parse(input);
  const existing = await repo.findClientById(actor.id, id);
  if (!existing) throw new NotFoundError("Cliente non trovato");
  await withAudit(actor, "personal_client.updated", "PersonalClient", async (tx) => {
    await repo.updateClient(actor.id, id, data, tx);
    return { id };
  });
}

export async function deletePersonalClient(
  actor: AuthUser,
  id: string,
): Promise<void> {
  requirePermission(canUsePersonalFinance(actor));
  const existing = await repo.findClientById(actor.id, id);
  if (!existing) throw new NotFoundError("Cliente non trovato");
  await withAudit(actor, "personal_client.deleted", "PersonalClient", async (tx) => {
    await repo.softDeleteClient(actor.id, id, tx);
    return { id };
  });
}

/* ── Fatture personali ── */

/** Conto di accredito di una fattura personale: deve essere un PROPRIO conto attivo. */
async function assertPersonalAccount(actor: AuthUser, accountId: string): Promise<void> {
  const account = await repo.findAccountById(accountId);
  if (!account || !account.isActive || !canPickPersonalAccount(actor, account)) {
    throw new NotFoundError("Conto non trovato o non selezionabile");
  }
}

export async function createPersonalInvoice(
  actor: AuthUser,
  input: unknown,
): Promise<PersonalInvoiceData> {
  requirePermission(canUsePersonalFinance(actor));
  const data = createPersonalInvoiceSchema.parse(input);
  const client = await repo.findClientById(actor.id, data.personalClientId);
  if (!client) throw new NotFoundError("Cliente non trovato");
  if (await repo.invoiceNumberExists(actor.id, data.number)) {
    throw new ConflictError("Numero già usato da un'altra tua fattura");
  }
  await assertPersonalAccount(actor, data.toAccountId);
  const rates = await repo.getTaxRates(actor.id);
  const taxPercent = data.taxPercent ?? rates.personalTaxRate ?? 0;
  return withAudit(actor, "personal_invoice.created", "PersonalInvoice", (tx) =>
    repo.createInvoice(
      actor.id,
      {
        personalClientId: data.personalClientId,
        number: data.number,
        issueDate: data.issueDate,
        description: data.description,
        amount: data.amount,
        currency: data.currency,
        notes: data.notes ?? null,
        toAccountId: data.toAccountId,
        taxPercent,
      },
      tx,
    ),
  );
}

export async function updatePersonalInvoice(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<void> {
  requirePermission(canUsePersonalFinance(actor));
  const data = updatePersonalInvoiceSchema.parse(input);
  const existing = await repo.findInvoiceById(actor.id, id);
  if (!existing) throw new NotFoundError("Fattura non trovata");
  if (data.personalClientId) {
    const client = await repo.findClientById(actor.id, data.personalClientId);
    if (!client) throw new NotFoundError("Cliente non trovato");
  }
  if (data.number && (await repo.invoiceNumberExists(actor.id, data.number, id))) {
    throw new ConflictError("Numero già usato da un'altra tua fattura");
  }
  // Conto e percentuale fissano i movimenti dell'incasso: una volta incassata
  // la fattura non si possono più cambiare sotto ai movimenti già creati.
  if (
    (data.toAccountId !== undefined || data.taxPercent !== undefined) &&
    existing.status === PersonalInvoiceStatus.paid
  ) {
    throw new ConflictError(
      "Conto e percentuale tasse non sono modificabili su una fattura già incassata",
    );
  }
  if (data.toAccountId) {
    await assertPersonalAccount(actor, data.toAccountId);
  }
  await withAudit(actor, "personal_invoice.updated", "PersonalInvoice", async (tx) => {
    await repo.updateInvoice(actor.id, id, data, tx);
    return { id };
  });
}

/**
 * Movimenti dell'incasso: entrata sul conto di accredito della fattura (o,
 * per le fatture create prima di questo campo, sul conto principale
 * personale) e, se c'è una percentuale e un conto tasse diverso,
 * l'accantonamento. Nessun movimento se non c'è alcun conto disponibile.
 */
async function createCollectionMovements(
  actor: AuthUser,
  invoice: PersonalInvoiceData,
  paidAt: Date,
  tx: DbClient,
): Promise<void> {
  const slots = await repo.getPersonalAccounts(actor.id);
  const toAccountId = invoice.toAccountId ?? slots.personalMainAccountId;
  if (!toAccountId) return;

  await moneyService.createAutoMovement(
    actor,
    {
      toAccountId,
      amount: invoice.amount,
      movementDate: paidAt,
      reason: `Incasso fattura personale ${invoice.number}`,
      personalInvoiceId: invoice.id,
    },
    tx,
  );

  const taxPercent = invoice.taxPercent ?? 0;
  const taxAccountId = slots.personalTaxAccountId;
  if (taxPercent > 0 && taxAccountId && taxAccountId !== toAccountId) {
    const taxAmount = percentOf(invoice.amount, taxPercent);
    if (taxAmount > 0) {
      await moneyService.createAutoMovement(
        actor,
        {
          fromAccountId: toAccountId,
          toAccountId: taxAccountId,
          amount: taxAmount,
          movementDate: paidAt,
          reason: `Accantonamento tasse ${taxPercent}% – ${invoice.number}`,
          personalInvoiceId: invoice.id,
        },
        tx,
      );
    }
  }
}

/**
 * Storna i movimenti dell'incasso: nette l'intera storia dei movimenti
 * collegati alla fattura (vedi `computeReversalPairs`) e crea i movimenti
 * inversi per quanto resta netto. I movimenti originali non si toccano mai.
 */
async function reverseInvoiceMovements(
  actor: AuthUser,
  invoice: PersonalInvoiceData,
  tx: DbClient,
): Promise<void> {
  const movements = await moneyRepo.listMovementsByPersonalInvoiceId(invoice.id, tx);
  for (const pair of computeReversalPairs(movements)) {
    await moneyService.createAutoMovement(
      actor,
      {
        fromAccountId: pair.reverseFrom,
        toAccountId: pair.reverseTo,
        amount: pair.amount,
        movementDate: new Date(),
        reason: pair.reason ? `Storno: ${pair.reason}` : "Storno incasso fattura personale",
        personalInvoiceId: invoice.id,
      },
      tx,
    );
  }
}

/**
 * Cambio stato con transizioni esplicite; paid imposta paidAt (e genera i
 * movimenti di incasso/accantonamento), il ritorno a issued/cancelled lo
 * azzera (e storna i movimenti). Tutto nella stessa transazione.
 * Su una fattura già incassata, paid + una paidAt di giorno diverso cambia la
 * data di incasso: storno dei movimenti e ricreazione con la nuova data
 * (mai modifica dei movimenti storici). Stessa data o paidAt assente: no-op.
 */
export async function setPersonalInvoiceStatus(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<void> {
  requirePermission(canUsePersonalFinance(actor));
  const { status, paidAt } = setPersonalInvoiceStatusSchema.parse(input);
  const existing = await repo.findInvoiceById(actor.id, id);
  if (!existing) throw new NotFoundError("Fattura non trovata");
  if (existing.status === status) {
    const dayKey = (d: Date) => d.toISOString().slice(0, 10);
    if (
      status !== PersonalInvoiceStatus.paid ||
      !paidAt ||
      (existing.paidAt && dayKey(existing.paidAt) === dayKey(paidAt))
    ) {
      return;
    }
    await transaction(async (tx) => {
      await repo.updateInvoice(actor.id, id, { paidAt }, tx);
      await recordAudit(
        {
          userId: actor.id,
          action: "personal_invoice.paid_at_changed",
          entityType: "PersonalInvoice",
          entityId: id,
        },
        tx,
      );
      await reverseInvoiceMovements(actor, existing, tx);
      await createCollectionMovements(actor, existing, paidAt, tx);
    });
    return;
  }
  if (!PERSONAL_INVOICE_TRANSITIONS[existing.status].includes(status)) {
    throw new InvalidStateTransitionError(
      `Transizione non consentita: ${existing.status} → ${status}`,
    );
  }
  const newPaidAt = status === PersonalInvoiceStatus.paid ? (paidAt ?? new Date()) : null;

  await transaction(async (tx) => {
    await repo.updateInvoice(actor.id, id, { status, paidAt: newPaidAt }, tx);
    await recordAudit(
      {
        userId: actor.id,
        action: "personal_invoice.status_changed",
        entityType: "PersonalInvoice",
        entityId: id,
      },
      tx,
    );
    if (status === PersonalInvoiceStatus.paid) {
      await createCollectionMovements(actor, existing, newPaidAt ?? new Date(), tx);
    } else if (existing.status === PersonalInvoiceStatus.paid) {
      await reverseInvoiceMovements(actor, existing, tx);
    }
  });
}

export async function deletePersonalInvoice(
  actor: AuthUser,
  id: string,
): Promise<void> {
  requirePermission(canUsePersonalFinance(actor));
  const existing = await repo.findInvoiceById(actor.id, id);
  if (!existing) throw new NotFoundError("Fattura non trovata");
  await transaction(async (tx) => {
    await repo.softDeleteInvoice(actor.id, id, tx);
    await recordAudit(
      {
        userId: actor.id,
        action: "personal_invoice.deleted",
        entityType: "PersonalInvoice",
        entityId: id,
      },
      tx,
    );
    if (existing.status === PersonalInvoiceStatus.paid) {
      await reverseInvoiceMovements(actor, existing, tx);
    }
  });
}

/* ── Versamenti tasse ── */

export async function createPersonalTaxPayment(
  actor: AuthUser,
  input: unknown,
): Promise<PersonalTaxPaymentData> {
  requirePermission(canUsePersonalFinance(actor));
  const data = createPersonalTaxPaymentSchema.parse(input);
  return withAudit(actor, "personal_tax_payment.created", "PersonalTaxPayment", (tx) =>
    repo.createTaxPayment(
      actor.id,
      {
        amount: data.amount,
        currency: data.currency,
        paidAt: data.paidAt,
        note: data.note ?? null,
      },
      tx,
    ),
  );
}

export async function deletePersonalTaxPayment(
  actor: AuthUser,
  id: string,
): Promise<void> {
  requirePermission(canUsePersonalFinance(actor));
  const existing = await repo.findTaxPaymentById(actor.id, id);
  if (!existing) throw new NotFoundError("Versamento non trovato");
  await withAudit(
    actor,
    "personal_tax_payment.deleted",
    "PersonalTaxPayment",
    async (tx) => {
      await repo.softDeleteTaxPayment(actor.id, id, tx);
      return { id };
    },
  );
}

/* ── Percentuali di accantonamento ── */

export async function updatePersonalTaxRates(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canUsePersonalFinance(actor));
  const rates = updateTaxRatesSchema.parse(input);
  if (rates.personalTaxRate === undefined && rates.companyTaxRate === undefined) {
    return;
  }
  await withAudit(actor, "personal_finance.rates_updated", "UserProfile", async (tx) => {
    await repo.setTaxRates(actor.id, rates, tx);
    return { id: actor.id };
  });
}
