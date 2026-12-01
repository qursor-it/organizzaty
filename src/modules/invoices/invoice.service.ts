import { addDays } from "date-fns";
import type { InvoiceStatus, InvoicingMode } from "@/generated/prisma/client";
import { type DbClient, type TxClient, transaction } from "@/lib/db";
import { ConflictError, InvalidStateTransitionError, NotFoundError, ValidationError } from "@/lib/errors";
import { computeDocumentTotals, resolveTaxRate } from "@/lib/fiscal";
import { formatMoney, roundMoney, sumMoney } from "@/lib/money";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { statusLabel } from "@/lib/status-badge";
import { recordAudit, writeAuditLog } from "@/modules/audit/audit.service";
import * as clientRepo from "@/modules/clients/client.repository";
import { assertProjectOfClient } from "@/modules/projects/project.service";
import * as quoteRepo from "@/modules/quotes/quote.repository";
import { resolveFiscalIssuer, type FiscalIssuer } from "@/modules/settings/fiscal-issuer.service";
import * as settingsRepo from "@/modules/settings/settings.repository";
import { getSettings } from "@/modules/settings/settings.service";
import type { AppSettingsData } from "@/modules/settings/settings.types";
import * as userRepo from "@/modules/users/user.repository";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import * as invoiceRepo from "./invoice.repository";
import { formatInvoiceNumber, invoiceYear, numberingScopeFor } from "./invoice.numbering";
import { canManageInvoices, canReadInvoices } from "./invoice.permissions";
import {
  changeInvoiceStatusSchema,
  createInvoiceSchema,
  listInvoicesQuerySchema,
  updateInvoiceSchema,
} from "./invoice.schema";
import type {
  ComputedInvoice,
  CreateInvoiceInput,
  InvoiceWithLines,
  PaginatedInvoices,
} from "./invoice.types";
import type { QuoteData } from "@/modules/quotes/quote.types";

/** Transizioni di stato ammesse (usata anche dalla UI per filtrare le opzioni).
 * NOTA: recomputeInvoicePaid/setPaidAmount settano lo stato derivato dai
 * pagamenti direttamente in DB, bypassando questa mappa di proposito. */
export const INVOICE_TRANSITIONS: Record<InvoiceStatus, InvoiceStatus[]> = {
  draft: ["issued", "cancelled"],
  issued: ["draft", "paid", "cancelled"],
  partially_paid: ["issued", "paid", "cancelled"],
  paid: ["issued"],
  overdue: ["issued", "paid", "cancelled"],
  cancelled: ["draft"],
};

/** Calcolo puro: l'emittente (regime e contributo) è già risolto dal chiamante. */
function computeInvoice(
  input: CreateInvoiceInput,
  issuedByUserId: string,
  issuer: FiscalIssuer,
  settings: AppSettingsData,
): ComputedInvoice {
  const issuerTaxRegime = issuer.taxRegime;
  const contributoPrevidenzialeRate = input.contributoPrevidenzialeRate ?? issuer.contributoPrevidenzialeRate;
  const taxRate = resolveTaxRate({
    forfettario: issuerTaxRegime === "forfettario",
    requested: input.taxRate,
    settingsDefault: settings.quoteDefaultTaxRate,
  });
  const marcaDaBolloAmount =
    input.marcaDaBolloAmount ?? settings.marcaDaBolloAmount;

  const lines = input.lines.map((l, i) => ({
    position: i,
    title: l.title,
    description: l.description ?? null,
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    taxRate: l.taxRate,
    discountAmount: l.discountAmount,
    lineTotal: roundMoney(l.quantity * l.unitPrice - l.discountAmount),
  }));
  const subtotalAmount = sumMoney(lines.map((l) => l.lineTotal));

  const totals = computeDocumentTotals({
    subtotalAmount,
    discountAmount: input.discountAmount,
    issuerTaxRegime,
    contributoPrevidenzialeRate,
    taxRate,
    marcaDaBolloApplied: input.marcaDaBolloApplied,
    marcaDaBolloAmount,
  });

  return {
    issuedByUserId,
    subtotalAmount: totals.subtotalAmount,
    discountAmount: totals.discountAmount,
    issuerTaxRegime,
    contributoPrevidenzialeRate: totals.contributoPrevidenzialeRate,
    contributoPrevidenzialeAmount: totals.contributoPrevidenzialeAmount,
    taxRate: totals.taxRate,
    taxAmount: totals.taxAmount,
    marcaDaBolloApplied: totals.marcaDaBolloApplied,
    marcaDaBolloAmount: totals.marcaDaBolloAmount,
    totalAmount: totals.totalAmount,
    lines,
  };
}

/** Chi emette deve essere un membro dell'azienda: la sua numerazione è nell'azienda. */
async function assertIssuerIsMember(userId: string): Promise<void> {
  if (!(await userRepo.findById(userId))) {
    throw new ValidationError("L'emittente non fa parte di questa azienda");
  }
}

/**
 * Riserva il numero nella transazione della fattura, con la modalità già letta
 * (e bloccata) da `lockInvoicingMode`. Modalità azienda: contatore
 * dell'azienda; professionista: contatore dell'emittente.
 */
async function reserveNumber(
  tx: TxClient,
  mode: InvoicingMode,
  issuedByUserId: string,
): Promise<{ number: string; numberingScope: string }> {
  const year = invoiceYear();
  const reserved =
    mode === "azienda"
      ? await settingsRepo.reserveInvoiceSequence(year, tx)
      : await userRepo.reserveInvoiceSequence(issuedByUserId, year, tx);
  return { number: formatInvoiceNumber(reserved), numberingScope: numberingScopeFor(mode, issuedByUserId) };
}

export async function listInvoices(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedInvoices> {
  requirePermission(canReadInvoices(actor), "Solo owner/admin");
  return invoiceRepo.list(listInvoicesQuerySchema.parse(query ?? {}));
}

/** Id dei preventivi con almeno una fattura attiva (per i confronti incrociati). */
export async function listInvoiceQuoteIds(actor: AuthUser): Promise<string[]> {
  requirePermission(canReadInvoices(actor), "Solo owner/admin");
  return invoiceRepo.listQuoteIdsWithInvoices();
}

/** Riepilogo per la lista fatture: totale fatturato, incassato, da incassare. */
export async function getInvoicesSummary(
  actor: AuthUser,
  query: unknown,
): Promise<{ totalAmount: number; paidAmount: number; dueAmount: number }> {
  requirePermission(canReadInvoices(actor), "Solo owner/admin");
  const { totalAmount, paidAmount } = await invoiceRepo.sumAmounts(
    listInvoicesQuerySchema.parse(query ?? {}),
  );
  return { totalAmount, paidAmount, dueAmount: totalAmount - paidAmount };
}

/** Fatturato per l'obiettivo di fatturato: fatture emesse o pagate (no bozze, no annullate). */
export async function getIssuedOrPaidTotal(actor: AuthUser): Promise<number> {
  requirePermission(canReadInvoices(actor), "Solo owner/admin");
  return invoiceRepo.sumIssuedOrPaidAmount();
}

export async function getInvoice(
  actor: AuthUser,
  id: string,
): Promise<InvoiceWithLines> {
  requirePermission(canReadInvoices(actor), "Solo owner/admin");
  const invoice = await invoiceRepo.findById(id);
  if (!invoice) throw new NotFoundError("Fattura non trovata");
  return invoice;
}

export async function createInvoice(
  actor: AuthUser,
  input: unknown,
): Promise<InvoiceWithLines> {
  requirePermission(canManageInvoices(actor), "Solo owner/admin");
  const data = createInvoiceSchema.parse(input);
  if (!(await clientRepo.exists(data.clientId))) {
    throw new NotFoundError("Cliente non trovato");
  }
  await assertProjectOfClient(data.projectId, data.clientId);
  const issuedByUserId = data.issuedByUserId ?? actor.id;
  await assertIssuerIsMember(issuedByUserId);
  const settings = await getSettings();
  const issueDate = data.issueDate ?? new Date();
  const dueDate =
    data.dueDate ?? addDays(issueDate, settings.invoiceDefaultPaymentDueDays);

  // Modalità, numero e fattura in un'unica transazione. Il lock sulla modalità è
  // il primo passo: il cambio di modalità aspetta la fine di questa fattura. Se
  // la create fallisce dopo la riserva, il rollback restituisce il numero
  // (niente numeri fattura bruciati).
  const created = await transaction(async (tx) => {
    const mode = await settingsRepo.lockInvoicingMode(tx, "share");
    const { number, numberingScope } = await reserveNumber(tx, mode, issuedByUserId);
    const issuer = await resolveFiscalIssuer(issuedByUserId, numberingScope, tx);
    const computed = computeInvoice(data, issuedByUserId, issuer, settings);
    const invoice = await invoiceRepo.create(
      {
        ...computed,
        numberingScope,
        clientId: data.clientId,
        projectId: data.projectId,
        number,
        issueDate,
        dueDate,
        notes: data.notes,
        currency: settings.defaultCurrency,
      },
      actor.id,
      tx,
    );
    await recordAudit(
      {
        userId: actor.id,
        action: "invoice.created",
        entityType: "Invoice",
        entityId: invoice.id,
        after: { number: invoice.number, totalAmount: invoice.totalAmount },
      },
      tx,
    );
    return invoice;
  });

  // ponytail: timeline/notifiche best-effort fuori dalla tx — l'integrità riguarda solo i dati economici
  await recordTimelineEvent({
    entityType: "Invoice",
    entityId: created.id,
    clientId: created.clientId,
    type: "invoice_created",
    title: `Fattura ${created.number} (${formatMoney(created.totalAmount)})`,
    createdById: actor.id,
  });
  return created;
}

/**
 * Duplica una fattura in una nuova bozza indipendente: stesso cliente,
 * progetto, valuta e impostazioni fiscali, con tutte le righe copiate e i
 * totali ricalcolati da quelle (come in createInvoice). Non si copiano
 * numero (ne riserva uno nuovo, qui sotto, come createInvoice), date di
 * emissione/scadenza (ridefinite come in creazione), pagamenti, allegati,
 * preventivo collegato e stato (parte "draft", il default di create):
 * duplicare è un documento nuovo da modificare liberamente, non uno stato
 * dell'originale, che resta intatto.
 */
export async function duplicateInvoice(
  actor: AuthUser,
  id: string,
): Promise<InvoiceWithLines> {
  requirePermission(canManageInvoices(actor), "Solo owner/admin");
  const source = await invoiceRepo.findById(id);
  if (!source) throw new NotFoundError("Fattura non trovata");

  const settings = await getSettings();
  const issueDate = new Date();
  const dueDate = addDays(issueDate, settings.invoiceDefaultPaymentDueDays);

  const lines = source.lines.map((l, i) => ({
    position: i,
    title: l.title,
    description: l.description,
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    taxRate: l.taxRate,
    discountAmount: l.discountAmount,
    lineTotal: roundMoney(l.quantity * l.unitPrice - l.discountAmount),
  }));

  // Numerazione + create + audit in un'unica transazione, come createInvoice:
  // se la create fallisce a metà, il rollback restituisce il numero riservato.
  const created = await transaction(async (tx) => {
    const mode = await settingsRepo.lockInvoicingMode(tx, "share");
    const { number, numberingScope } = await reserveNumber(tx, mode, source.issuedByUserId);

    // Stessa fiscalità dell'originale, salvo che la copia cambi ambito (la
    // modalità è cambiata dall'anno scorso): allora vale l'emittente di oggi.
    // Il campo in DB è una stringa libera, computeDocumentTotals vuole il literal type.
    let fiscal = {
      regime: source.issuerTaxRegime === "forfettario" ? ("forfettario" as const) : ("ordinario" as const),
      contributoRate: source.contributoPrevidenzialeRate,
      taxRate: source.taxRate,
    };
    if (numberingScope !== source.numberingScope) {
      const issuer = await resolveFiscalIssuer(source.issuedByUserId, numberingScope, tx);
      fiscal = {
        regime: issuer.taxRegime,
        contributoRate: issuer.contributoPrevidenzialeRate,
        taxRate: resolveTaxRate({
          forfettario: issuer.taxRegime === "forfettario",
          // L'aliquota dell'originale si tiene solo se era una scelta (regime
          // ordinario): lo 0% di un forfettario non è un'aliquota da portare con sé.
          requested: fiscal.regime === "ordinario" ? source.taxRate : undefined,
          settingsDefault: settings.quoteDefaultTaxRate,
        }),
      };
    }
    const totals = computeDocumentTotals({
      subtotalAmount: sumMoney(lines.map((l) => l.lineTotal)),
      discountAmount: source.discountAmount,
      issuerTaxRegime: fiscal.regime,
      contributoPrevidenzialeRate: fiscal.contributoRate,
      taxRate: fiscal.taxRate,
      marcaDaBolloApplied: source.marcaDaBolloApplied,
      marcaDaBolloAmount: source.marcaDaBolloAmount,
    });
    const invoice = await invoiceRepo.create(
      {
        clientId: source.clientId,
        projectId: source.projectId ?? undefined,
        // Niente quoteId: la copia è indipendente dal preventivo di origine.
        issuedByUserId: source.issuedByUserId,
        numberingScope,
        number,
        issueDate,
        dueDate,
        notes: source.notes ?? undefined,
        currency: source.currency,
        issuerTaxRegime: fiscal.regime,
        subtotalAmount: totals.subtotalAmount,
        discountAmount: totals.discountAmount,
        contributoPrevidenzialeRate: totals.contributoPrevidenzialeRate,
        contributoPrevidenzialeAmount: totals.contributoPrevidenzialeAmount,
        taxRate: totals.taxRate,
        taxAmount: totals.taxAmount,
        marcaDaBolloApplied: totals.marcaDaBolloApplied,
        marcaDaBolloAmount: totals.marcaDaBolloAmount,
        totalAmount: totals.totalAmount,
        lines,
      },
      actor.id,
      tx,
    );
    await recordAudit(
      {
        userId: actor.id,
        action: "invoice.duplicated",
        entityType: "Invoice",
        entityId: invoice.id,
        after: { number: invoice.number, sourceId: source.id },
      },
      tx,
    );
    return invoice;
  });

  // ponytail: timeline/notifiche best-effort fuori dalla tx — stesso schema di createInvoice
  await recordTimelineEvent({
    entityType: "Invoice",
    entityId: created.id,
    clientId: created.clientId,
    type: "invoice_created",
    title: `Fattura ${created.number} (${formatMoney(created.totalAmount)})`,
    createdById: actor.id,
  });
  return created;
}

export async function createInvoiceFromQuote(
  actor: AuthUser,
  quoteId: string,
): Promise<InvoiceWithLines> {
  requirePermission(canManageInvoices(actor), "Solo owner/admin");
  const quote = await quoteRepo.findById(quoteId);
  if (!quote) throw new NotFoundError("Preventivo non trovato");
  if (quote.status !== "accepted") {
    throw new ConflictError("Solo i preventivi accettati possono diventare fattura");
  }

  const settings = await getSettings();
  const issueDate = new Date();
  const dueDate = addDays(issueDate, settings.invoiceDefaultPaymentDueDays);

  // Numerazione + create fattura + cambio stato preventivo in un'unica
  // transazione: un crash a metà lascerebbe un preventivo "accepted" con una
  // fattura già emessa (doppia fatturazione) o un numero fattura bruciato.
  // Niente changeQuoteStatus (servizio): scrive audit/timeline suoi fuori tx.
  const created = await transaction(async (tx) => {
    const mode = await settingsRepo.lockInvoicingMode(tx, "share");
    const { number, numberingScope } = await reserveNumber(tx, mode, quote.issuedByUserId);
    const invoice = await invoiceRepo.create(
      {
        clientId: quote.clientId,
        projectId: quote.projectId ?? undefined,
        quoteId: quote.id,
        issuedByUserId: quote.issuedByUserId,
        numberingScope,
        number,
        issueDate,
        dueDate,
        currency: quote.currency,
        subtotalAmount: quote.subtotalAmount,
        discountAmount: quote.discountAmount,
        issuerTaxRegime: quote.issuerTaxRegime,
        contributoPrevidenzialeRate: quote.contributoPrevidenzialeRate,
        contributoPrevidenzialeAmount: quote.contributoPrevidenzialeAmount,
        taxRate: quote.taxRate,
        taxAmount: quote.taxAmount,
        marcaDaBolloApplied: quote.marcaDaBolloApplied,
        marcaDaBolloAmount: quote.marcaDaBolloAmount,
        totalAmount: quote.totalAmount,
        lines: quote.lines.map((l, i) => ({
          position: i,
          title: l.title,
          // `QuoteLine.description` è la proiezione in testo semplice di
          // `descriptionHtml` (derivata in quote.service.ts): la fattura copia
          // il testo, non il markup dell'editor, e resta indipendente dal
          // template del documento preventivo.
          description: l.description,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          taxRate: l.taxRate,
          discountAmount: l.discountAmount,
          lineTotal: l.lineTotal,
        })),
      },
      actor.id,
      tx,
    );
    await recordAudit(
      {
        userId: actor.id,
        action: "invoice.created",
        entityType: "Invoice",
        entityId: invoice.id,
        after: { number: invoice.number, fromQuote: quote.number },
      },
      tx,
    );
    // Il preventivo fatturato esce dai "preventivi aperti" (prospettive, KPI)
    // e dal picker fattura-da-preventivo.
    await quoteRepo.changeStatus(quote.id, "invoiced", {}, actor.id, "accepted", tx);
    await recordAudit(
      {
        userId: actor.id,
        action: "quote.status_changed",
        entityType: "Quote",
        entityId: quote.id,
        before: { number: quote.number, status: quote.status },
        after: { number: quote.number, status: "invoiced" },
      },
      tx,
    );
    return invoice;
  });

  // ponytail: timeline/notifiche best-effort fuori dalla tx — l'integrità riguarda solo i dati economici
  await recordTimelineEvent({
    entityType: "Quote",
    entityId: quote.id,
    clientId: quote.clientId,
    type: "quote_status_changed",
    title: `Preventivo ${quote.number}: stato ${statusLabel("quote", quote.status)} → ${statusLabel("quote", "invoiced")}`,
    createdById: actor.id,
  });
  return created;
}

/**
 * Collega un preventivo accettato a una fattura già esistente (creata senza
 * preventivo), stesso effetto collaterale di `createInvoiceFromQuote` sullo
 * stato del preventivo ma senza toccare righe/importi già inseriti in
 * fattura: collegamento leggero, non una rigenerazione.
 */
export async function linkQuoteToInvoice(
  actor: AuthUser,
  invoiceId: string,
  quoteId: string,
): Promise<InvoiceWithLines> {
  requirePermission(canManageInvoices(actor), "Solo owner/admin");
  const invoice = await invoiceRepo.findById(invoiceId);
  if (!invoice) throw new NotFoundError("Fattura non trovata");
  if (invoice.quoteId) {
    throw new ConflictError("Fattura già collegata a un preventivo");
  }
  const quote = await quoteRepo.findById(quoteId);
  if (!quote) throw new NotFoundError("Preventivo non trovato");
  if (quote.status !== "accepted") {
    throw new ConflictError(
      "Solo i preventivi accettati possono essere collegati a una fattura",
    );
  }

  await transaction(async (tx) => {
    await invoiceRepo.linkQuote(invoiceId, quoteId, actor.id, tx);
    await recordAudit(
      {
        userId: actor.id,
        action: "invoice.quote_linked",
        entityType: "Invoice",
        entityId: invoiceId,
        // Il numero del preventivo, non il suo id: nel registro "PRV-2026-001"
        // si riconosce, "clx8k2…" va cercato altrove.
        after: { number: invoice.number, quoteId, quoteNumber: quote.number },
      },
      tx,
    );
    await quoteRepo.changeStatus(quote.id, "invoiced", {}, actor.id, "accepted", tx);
    await recordAudit(
      {
        userId: actor.id,
        action: "quote.status_changed",
        entityType: "Quote",
        entityId: quote.id,
        before: { number: quote.number, status: quote.status },
        after: { number: quote.number, status: "invoiced" },
      },
      tx,
    );
  });

  await recordTimelineEvent({
    entityType: "Quote",
    entityId: quote.id,
    clientId: quote.clientId,
    type: "quote_status_changed",
    title: `Preventivo ${quote.number}: stato ${statusLabel("quote", quote.status)} → ${statusLabel("quote", "invoiced")}`,
    createdById: actor.id,
  });

  return (await invoiceRepo.findById(invoiceId))!;
}

/**
 * Snapshot per l'audit: stessa scelta di quoteAuditSnapshot — testata più il
 * numero di righe. Prima la entry registrava il solo `totalAmount` in `after`,
 * quindi il dettaglio non poteva dire da quale valore si fosse partiti.
 * `existing` e `updated` sono già in memoria: nessuna query in più.
 */
function invoiceAuditSnapshot(i: InvoiceWithLines) {
  return {
    number: i.number,
    status: i.status,
    clientId: i.clientId,
    projectId: i.projectId,
    quoteId: i.quoteId,
    issueDate: i.issueDate,
    dueDate: i.dueDate,
    subtotalAmount: i.subtotalAmount,
    discountAmount: i.discountAmount,
    taxAmount: i.taxAmount,
    totalAmount: i.totalAmount,
    paidAmount: i.paidAmount,
    currency: i.currency,
    // `?.`: il payload si costruisce fuori dal try/catch di writeAuditLog, e
    // la promessa è che l'audit non faccia mai fallire l'operazione principale.
    lines: i.lines?.length ?? 0,
  };
}

export async function updateInvoice(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<InvoiceWithLines> {
  requirePermission(canManageInvoices(actor), "Solo owner/admin");
  const existing = await invoiceRepo.findById(id);
  if (!existing) throw new NotFoundError("Fattura non trovata");
  const data = updateInvoiceSchema.parse({
    ...(input as Record<string, unknown>),
    issuedByUserId:
      (input as CreateInvoiceInput).issuedByUserId ?? existing.issuedByUserId,
  });
  // La fiscalità segue l'ambito con cui la fattura è nata, non la modalità di oggi.
  const settings = await getSettings();
  const issuer = await resolveFiscalIssuer(existing.issuedByUserId, existing.numberingScope);
  const computed = computeInvoice(data, existing.issuedByUserId, issuer, settings);
  await invoiceRepo.replaceLinesAndUpdate(
    id,
    {
      ...computed,
      notes: data.notes,
      issueDate: data.issueDate ?? existing.issueDate ?? undefined,
      dueDate: data.dueDate ?? existing.dueDate ?? undefined,
    },
    actor.id,
    data.expectedUpdatedAt,
  );
  const updated = await invoiceRepo.findById(id);
  await writeAuditLog({
    userId: actor.id,
    action: "invoice.updated",
    entityType: "Invoice",
    entityId: id,
    before: invoiceAuditSnapshot(existing),
    after: updated ? invoiceAuditSnapshot(updated) : undefined,
  });
  return updated!;
}

/**
 * Se la fattura ha un preventivo collegato ancora in stato "invoiced", lo
 * carica per un eventuale ripristino: quando la fattura non è più attiva
 * (annullata/cancellata) il preventivo non deve restare bloccato su
 * "fatturato" — stato altrimenti terminale (vedi QUOTE_TRANSITIONS).
 */
async function findLinkedInvoicedQuote(
  quoteId: string | null,
): Promise<QuoteData | null> {
  if (!quoteId) return null;
  const quote = await quoteRepo.findById(quoteId);
  return quote && quote.status === "invoiced" ? quote : null;
}

/** Riporta ad "accepted" il preventivo collegato a una fattura non più attiva. */
async function revertQuoteToAccepted(
  quote: QuoteData,
  actor: AuthUser,
  tx: DbClient,
): Promise<void> {
  await quoteRepo.changeStatus(quote.id, "accepted", {}, actor.id, "invoiced", tx);
  await recordAudit(
    {
      userId: actor.id,
      action: "quote.status_changed",
      entityType: "Quote",
      entityId: quote.id,
      before: { number: quote.number, status: "invoiced" },
      after: { number: quote.number, status: "accepted" },
    },
    tx,
  );
}

async function recordQuoteRevertTimeline(
  quote: QuoteData,
  actor: AuthUser,
): Promise<void> {
  await recordTimelineEvent({
    entityType: "Quote",
    entityId: quote.id,
    clientId: quote.clientId,
    type: "quote_status_changed",
    title: `Preventivo ${quote.number}: stato ${statusLabel("quote", "invoiced")} → ${statusLabel("quote", "accepted")}`,
    createdById: actor.id,
  });
}

export async function changeInvoiceStatus(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<InvoiceWithLines> {
  requirePermission(canManageInvoices(actor), "Solo owner/admin");
  const existing = await invoiceRepo.findById(id);
  if (!existing) throw new NotFoundError("Fattura non trovata");
  const { status } = changeInvoiceStatusSchema.parse(input);

  if (status !== existing.status && !INVOICE_TRANSITIONS[existing.status].includes(status)) {
    throw new InvalidStateTransitionError(
      `Non è possibile passare da "${statusLabel("invoice", existing.status)}" a "${statusLabel("invoice", status)}"`,
    );
  }

  const linkedQuote =
    status === "cancelled"
      ? await findLinkedInvoicedQuote(existing.quoteId)
      : null;

  await transaction(async (tx) => {
    await invoiceRepo.changeStatus(id, status as InvoiceStatus, actor.id, existing.status, tx);
    if (linkedQuote) await revertQuoteToAccepted(linkedQuote, actor, tx);
  });

  await writeAuditLog({
    userId: actor.id,
    action: "invoice.status_changed",
    entityType: "Invoice",
    entityId: id,
    before: { number: existing.number, status: existing.status },
    after: { number: existing.number, status },
  });
  await recordTimelineEvent({
    entityType: "Invoice",
    entityId: id,
    clientId: existing.clientId,
    type: "invoice_status_changed",
    title: `Fattura ${existing.number}: stato ${statusLabel("invoice", existing.status)} → ${statusLabel("invoice", status)}`,
    createdById: actor.id,
  });
  if (linkedQuote) await recordQuoteRevertTimeline(linkedQuote, actor);
  return (await invoiceRepo.findById(id))!;
}

export async function archiveInvoice(
  actor: AuthUser,
  id: string,
): Promise<void> {
  requirePermission(canManageInvoices(actor), "Solo owner/admin");
  const existing = await invoiceRepo.findById(id);
  if (!existing) throw new NotFoundError("Fattura non trovata");

  const linkedQuote = await findLinkedInvoicedQuote(existing.quoteId);

  await transaction(async (tx) => {
    await invoiceRepo.softDelete(id, actor.id, tx);
    if (linkedQuote) await revertQuoteToAccepted(linkedQuote, actor, tx);
  });
  if (linkedQuote) await recordQuoteRevertTimeline(linkedQuote, actor);
}
