import { addDays } from "date-fns";
import type { QuoteStatus } from "@/generated/prisma/client";
import {
  ConflictError,
  InvalidStateTransitionError,
  NotFoundError,
  PermissionDeniedError,
  ValidationError,
} from "@/lib/errors";
import { currentOrganizationId } from "@/lib/organization-context";
import { isAdmin, isOwner, requirePermission, type AuthUser } from "@/lib/permissions";
import { statusLabel } from "@/lib/status-badge";
import { computeDocumentTotals, resolveTaxRate } from "@/lib/fiscal";
import { htmlToPlainText } from "@/lib/pdf/html-to-text";
import { resolveQuoteDocFont } from "@/lib/quote-doc/fonts";
import { formatMoney, sumMoney, roundMoney } from "@/lib/money";
import { generateQuotePdf } from "@/lib/pdf/quote-pdf";
import {
  createStorageProvider,
  generateStorageKey,
} from "@/lib/storage";
import { auditActor, hasAuditEntry, writeAuditLog } from "@/modules/audit/audit.service";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import { canReadClients } from "@/modules/clients/client.permissions";
import * as clientRepo from "@/modules/clients/client.repository";
import { assertProjectOfClient } from "@/modules/projects/project.service";
import { getClientLogo } from "@/modules/clients/client.service";
import * as userRepo from "@/modules/users/user.repository";
import { resolveFiscalIssuer } from "@/modules/settings/fiscal-issuer.service";
import { numberingScopeFor, ORGANIZATION_NUMBERING_SCOPE } from "@/modules/invoices/invoice.numbering";
import {
  getPublicBrand,
  getSettings,
  reserveQuoteNumber,
} from "@/modules/settings/settings.service";
import * as quoteRepo from "./quote.repository";
import { canManageQuotes, canReadQuotes } from "./quote.permissions";
import {
  changeQuoteStatusSchema,
  createQuoteSchema,
  listQuotesQuerySchema,
  quoteClauseTemplateCreateSchema,
  quoteClauseTemplateUpdateSchema,
  updateQuoteAttributionSchema,
  updateQuoteDocumentSchema,
  updateQuoteSchema,
  updateQuoteTextsSchema,
} from "./quote.schema";
import { sanitizeOptionalQuoteHtml, sanitizeQuoteHtml } from "./quote.sanitize";
import type {
  ComputedQuote,
  ComputedQuoteLine,
  CreateQuoteInput,
  PaginatedQuotes,
  QuoteClauseTemplateData,
  QuoteDocumentClient,
  QuoteDocumentData,
  QuoteIssuer,
  QuoteLineData,
  QuotePdfData,
  QuoteWithLines,
} from "./quote.types";
import { QUOTE_TEMPLATE_LEGACY } from "./quote.types";

interface ResolvedFiscal extends ComputedQuote {
  issuedByUserId: string;
}

/** Il minimo che serve per calcolare testata e righe: lo soddisfa CreateQuoteInput. */
type ComputableQuote = Pick<
  CreateQuoteInput,
  "lines" | "discountAmount" | "taxRate" | "issuedByUserId"
>;

/** Transizioni di stato ammesse (usata anche dalla UI per filtrare le opzioni). */
export const QUOTE_TRANSITIONS: Record<QuoteStatus, QuoteStatus[]> = {
  draft: ["sent", "accepted", "cancelled"],
  sent: ["draft", "accepted", "rejected", "expired", "cancelled"],
  accepted: ["sent", "invoiced", "cancelled"],
  // Stato terminale nel normale flusso (la fattura è un fatto avvenuto), ma
  // torna manualmente ad "accepted" se la fattura collegata viene annullata:
  // vedi invoice.service.ts (changeInvoiceStatus/archiveInvoice), che fa
  // questo automaticamente. La transizione manuale resta comunque disponibile
  // per i casi non coperti (es. collegamento sbagliato corretto a mano).
  invoiced: ["accepted"],
  rejected: ["draft", "sent"],
  expired: ["draft", "sent"],
  cancelled: ["draft"],
};

/**
 * I preventivi accettati sono immutabili per gli utenti non admin (vedi
 * CLAUDE.md, regola 5): solo owner/admin possono modificarne le righe o
 * rigenerare il PDF dopo l'accettazione. `canManageQuotes` resta il
 * controllo di base (accesso "manage" al modulo, che un owner può concedere
 * anche a un member); questo guard si aggiunge sopra, solo per lo stato
 * "accepted".
 *
 * Esportato perché lo applica anche la generazione delle versioni
 * (quote-version.service.ts): la regola 5 è una sola e vive qui.
 */
export function assertCanModifyAcceptedQuote(actor: AuthUser, status: QuoteStatus): void {
  if (status === "accepted" && !isAdmin(actor) && !isOwner(actor)) {
    throw new PermissionDeniedError(
      "I preventivi accettati sono modificabili solo da un amministratore",
    );
  }
}

/**
 * Cliente che si sta ASSEGNANDO a un preventivo: permesso e poi esistenza.
 *
 * Scegliere un cliente attraversa il modulo clienti — si sceglie da un elenco
 * di clienti, quindi serve poterlo leggere. Senza questa barriera un utente con
 * `quotes: manage` e `clients: none` associava id arbitrari e poi leggeva
 * l'anagrafica dalla porta di servizio: genera una versione, scarica il PDF, e
 * il documento contiene per design partita IVA, codice fiscale e indirizzo
 * (F-05 dell'audit — la redazione in lettura di `getQuoteDocumentData` da sola
 * non chiude questa via).
 *
 * L'ordine non è indifferente: il permesso PRIMA dell'esistenza, altrimenti il
 * `NotFoundError` diventa un oracolo su quali id di cliente esistono.
 *
 * La chiamano tutte e tre le scritture che toccano `Quote.clientId` — form
 * classico (`createQuote`/`updateQuote`) ed editor (`updateQuoteDocument`) —
 * solo quando il cliente cambia davvero: lasciare l'associazione com'è, o non
 * mandarla affatto, resta un gesto interno al preventivo.
 */
async function assertClientAssignable(
  actor: AuthUser,
  clientId: string,
): Promise<void> {
  requirePermission(
    canReadClients(actor),
    "Serve l'accesso ai clienti per scegliere il cliente del preventivo",
  );
  if (!(await clientRepo.exists(clientId))) {
    throw new NotFoundError("Cliente non trovato");
  }
}

/**
 * Righe pronte per la persistenza.
 *
 * `description` NON è un campo indipendente quando c'è `descriptionHtml`: è la
 * sua proiezione in testo semplice, derivata qui una volta sola. Così la
 * conversione in fattura (`InvoiceLine.description`) e il PDF legacy pdf-lib —
 * che non sanno renderizzare HTML — continuano a funzionare senza doversi
 * accorgere che la riga è diventata rich-text.
 *
 * L'HTML si sanitizza a questo confine: è l'unico punto da cui passa ogni
 * scrittura delle righe (form classico, editor, tool dell'agente).
 */
function computeLines(input: ComputableQuote["lines"]): ComputedQuoteLine[] {
  return input.map((l, i) => {
    const descriptionHtml = l.descriptionHtml
      ? sanitizeQuoteHtml(l.descriptionHtml) || null
      : null;
    return {
      ...(l.id ? { id: l.id } : {}),
      position: i,
      title: l.title,
      description: descriptionHtml
        ? htmlToPlainText(descriptionHtml) || null
        : (l.description ?? null),
      subtitle: l.subtitle ?? null,
      deliverable: l.deliverable ?? null,
      effortDays: l.effortDays ?? null,
      descriptionHtml,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      taxRate: l.taxRate,
      discountAmount: l.discountAmount,
      // effortDays resta fuori: è una stima da mostrare, non un moltiplicatore.
      lineTotal: roundMoney(l.quantity * l.unitPrice - l.discountAmount),
    };
  });
}

async function computeQuote(
  input: ComputableQuote,
  actor: AuthUser,
): Promise<ResolvedFiscal> {
  const issuedByUserId = input.issuedByUserId ?? actor.id;
  const settings = await getSettings();
  // Il preventivo segue la modalità di fatturazione solo per il regime fiscale:
  // la sua numerazione è già dell'azienda e la firma resta della persona.
  const issuer = await resolveFiscalIssuer(
    issuedByUserId,
    numberingScopeFor(settings.invoicingMode, issuedByUserId),
  );
  const issuerTaxRegime = issuer.taxRegime;
  const taxRate = resolveTaxRate({
    forfettario: issuerTaxRegime === "forfettario",
    requested: input.taxRate,
    settingsDefault: settings.quoteDefaultTaxRate,
  });

  const lines = computeLines(input.lines);
  const subtotalAmount = sumMoney(lines.map((l) => l.lineTotal));

  // Contributo previdenziale e marca da bollo non si applicano ai preventivi
  // (sono concetti fiscali da fattura): restano sempre a 0/false.
  const totals = computeDocumentTotals({
    subtotalAmount,
    discountAmount: input.discountAmount,
    issuerTaxRegime,
    taxRate,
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

export async function listQuotes(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedQuotes> {
  requirePermission(canReadQuotes(actor));
  return quoteRepo.list(listQuotesQuerySchema.parse(query ?? {}));
}

export async function getQuotesTotal(
  actor: AuthUser,
  query: unknown,
): Promise<number> {
  requirePermission(canReadQuotes(actor));
  return quoteRepo.sumTotalAmount(listQuotesQuerySchema.parse(query ?? {}));
}

/** Totale dei preventivi da fatturare: solo gli accettati. */
export async function getQuotesToInvoiceTotal(
  actor: AuthUser,
  query: unknown,
): Promise<number> {
  requirePermission(canReadQuotes(actor));
  const { search, clientId } = listQuotesQuerySchema.parse(query ?? {});
  return quoteRepo.sumAcceptedAmount({ search, clientId });
}

/** Totale dei preventivi già fatturati. */
export async function getQuotesInvoicedTotal(
  actor: AuthUser,
  query: unknown,
): Promise<number> {
  requirePermission(canReadQuotes(actor));
  const { search, clientId } = listQuotesQuerySchema.parse(query ?? {});
  return quoteRepo.sumInvoicedAmount({ search, clientId });
}

export async function getQuote(
  actor: AuthUser,
  id: string,
): Promise<QuoteWithLines> {
  requirePermission(canReadQuotes(actor));
  const quote = await quoteRepo.findById(id);
  if (!quote) throw new NotFoundError("Preventivo non trovato");
  return quote;
}

/**
 * Anagrafica del documento REDATTA: tutto ciò che appartiene al modulo clienti
 * e non al preventivo esce a `null` per chi non ha `clients: read`. Tipizzata
 * come l'intestazione meno l'identità, così un campo nuovo su
 * `QuoteDocumentClient` non può entrare nel documento senza passare da qui e
 * decidere se è pubblico o riservato.
 */
const ANAGRAFICA_REDATTA: Omit<QuoteDocumentClient, "id" | "name"> = {
  logoUrl: null,
  vatNumber: null,
  taxCode: null,
  addressLine1: null,
  addressLine2: null,
  city: null,
  postalCode: null,
  province: null,
  country: null,
};

/**
 * Lettura completa per l'editor e per il renderer del documento: preventivo,
 * anagrafica cliente e brand emittente in un colpo solo.
 *
 * È una LETTURA (`canReadQuotes`): chi può vedere un preventivo può vederne
 * l'anteprima; il permesso di modifica lo controlla il salvataggio
 * (`updateQuoteDocument`), non la visualizzazione.
 *
 * L'ANAGRAFICA del cliente però non è un dato del preventivo: partita IVA,
 * codice fiscale, indirizzo e logo appartengono al modulo clienti e senza
 * `clients: read` non escono da qui (F-05 dell'audit). Si REDIGE e non si
 * nega: resta il nome — chi ha accesso al preventivo deve poter sapere di chi
 * è il documento che sta modificando — e la forma del payload non cambia, così
 * l'editor resta usabile per chi ha solo i preventivi invece di rispondere con
 * un errore.
 */
/**
 * Emittente di un preventivo per lo spazio firme: nome da mostrare e firma
 * caricata dal profilo. `null` se l'utente non esiste più — il documento esce
 * allora senza spazio firme, non in errore.
 *
 * Senza controllo permessi, per costruzione: è un risolutore di composizione
 * chiamato da chi ha già autorizzato la lettura del preventivo.
 */
export async function getQuoteIssuer(userId: string): Promise<QuoteIssuer | null> {
  const [user, profile] = await Promise.all([
    userRepo.findById(userId),
    userRepo.getProfile(userId),
  ]);
  if (!user) return null;
  const fullName = [profile?.firstName, profile?.lastName].filter(Boolean).join(" ");
  const hasSignature = Boolean(profile?.signatureStorageKey && profile.signatureMimeType);
  return {
    userId,
    name: profile?.displayName || fullName || user.name,
    signatureUrl: hasSignature ? (profile?.signatureUrl ?? null) : null,
    signatureStorageKey: hasSignature ? profile!.signatureStorageKey : null,
    signatureMimeType: hasSignature ? profile!.signatureMimeType : null,
  };
}

export async function getQuoteDocumentData(
  actor: AuthUser,
  id: string,
): Promise<QuoteDocumentData> {
  requirePermission(canReadQuotes(actor));
  const quote = await quoteRepo.findById(id);
  if (!quote) throw new NotFoundError("Preventivo non trovato");

  const vedeAnagrafica = canReadClients(actor);

  // Letture indipendenti: il brand non dipende dal cliente, e il logo si
  // risolve dall'id del cliente sul preventivo (non serve attendere
  // l'anagrafica). Il logo non si legge affatto quando va redatto: è un dato
  // del cliente, e non chiederlo è la forma più onesta di non restituirlo.
  const [client, brand, logo, settings, issuer] = await Promise.all([
    clientRepo.findById(quote.clientId),
    getPublicBrand(),
    vedeAnagrafica ? getClientLogo(quote.clientId) : null,
    getSettings(),
    getQuoteIssuer(quote.issuedByUserId),
  ]);

  return {
    quote,
    client: client
      ? {
          id: client.id,
          name: client.name,
          ...(vedeAnagrafica
            ? {
                logoUrl: logo?.previewUrl ?? null,
                vatNumber: client.vatNumber,
                taxCode: client.taxCode,
                addressLine1: client.addressLine1,
                addressLine2: client.addressLine2,
                city: client.city,
                postalCode: client.postalCode,
                province: client.province,
                country: client.country,
              }
            : ANAGRAFICA_REDATTA),
        }
      : null,
    brand: {
      name: brand.name,
      logoUrl: brand.logoUrl?.trim() ? brand.logoUrl : null,
      website: brand.website,
    },
    fontKey: resolveQuoteDocFont(settings.quoteFontFamily),
    issuer: issuer ? { name: issuer.name, signatureUrl: issuer.signatureUrl } : null,
  };
}

/** Emittente/creatore devono essere membri dell'azienda (l'ex membro si cambia, non si sceglie). */
async function assertUserInOrganization(
  userId: string | null | undefined,
  who: string,
): Promise<void> {
  if (userId && !(await userRepo.findById(userId))) {
    throw new ValidationError(`${who} non e' nell'azienda: scegline un altro`);
  }
}

/**
 * Chi puo' intestare un preventivo a un ALTRO membro: owner, admin e l'account
 * di servizio del connettore (che agisce per conto di persone e deve poter
 * nominare chi parla). Un member con `quotes: manage` puo' intestarlo solo a se'.
 * `current` e' il valore gia' salvato (cambio attribuzione): lasciarlo com'e'
 * non e' un'assegnazione.
 */
function assertCanAttributeTo(
  actor: AuthUser,
  targets: { who: string; userId: string | undefined; current?: string | null }[],
): void {
  if (isOwner(actor) || isAdmin(actor) || actor.isServiceAccount) return;
  for (const { who, userId, current } of targets) {
    if (userId && userId !== actor.id && userId !== current) {
      throw new PermissionDeniedError(
        `${who} puo' essere solo l'utente corrente: per indicare un altro serve un amministratore`,
      );
    }
  }
}

export async function createQuote(
  actor: AuthUser,
  input: unknown,
): Promise<QuoteWithLines> {
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const data = createQuoteSchema.parse(input);
  assertCanAttributeTo(actor, [
    { who: "L'emittente", userId: data.issuedByUserId ?? undefined },
    { who: "Il creatore", userId: data.createdById },
  ]);
  // Un preventivo nasce sempre con un cliente (`createQuoteSchema` lo esige):
  // qui l'assegnazione c'è per definizione.
  await assertClientAssignable(actor, data.clientId);
  await assertProjectOfClient(data.projectId, data.clientId);
  await assertUserInOrganization(data.issuedByUserId, "L'emittente");
  await assertUserInOrganization(data.createdById, "Il creatore");
  const computed = await computeQuote(data, actor);
  const settings = await getSettings();
  const number = await reserveQuoteNumber();
  const issueDate = data.issueDate ?? new Date();
  const validUntil =
    data.validUntil ?? addDays(issueDate, settings.quoteDefaultValidityDays);

  const created = await quoteRepo.create(
    {
      ...computed,
      clientId: data.clientId,
      projectId: data.projectId,
      number,
      title: data.title,
      issueDate,
      validUntil,
      notes: data.notes,
      terms: data.terms,
      currency: settings.defaultCurrency,
    },
    actor.id,
    data.createdById ?? actor.id,
  );

  await writeAuditLog({
    userId: actor.id,
    action: "quote.created",
    entityType: "Quote",
    entityId: created.id,
    after: { number: created.number, totalAmount: created.totalAmount },
  });
  await recordTimelineEvent({
    entityType: "Quote",
    entityId: created.id,
    clientId: created.clientId,
    type: "quote_created",
    title: `Preventivo ${created.number} creato`,
    description: formatMoney(created.totalAmount),
    createdById: actor.id,
  });
  return created;
}

/** Titolo della copia: "<titolo> (copia)". Senza titolo, la copia resta senza. */
export function duplicateTitle(title: string | null): string | null {
  return title ? `${title} (copia)`.slice(0, 5000) : null;
}

/**
 * Duplica un preventivo in un NUOVO preventivo "draft", con numero proprio
 * (stessa riserva di `createQuote`) e date di emissione/validità fresche —
 * è un documento nuovo, non una fotocopia dello stato dell'originale. Righe,
 * clausole e il resto del documento (sottotitolo, oggetto, intro, timeline,
 * sezioni, template) sono copiati; i totali si RICALCOLANO dalle righe con
 * `computeQuote`, come ovunque — non sono mai un campo copiato così com'è.
 *
 * Non copia: numero, versioni, PDF, data di accettazione/rifiuto, stato
 * (sempre draft) né i collegamenti a fatture — sono fatti successi
 * all'originale, non al documento nuovo.
 *
 * Permesso di creazione (uguale a `createQuote`): consentito anche
 * duplicando un preventivo accettato, perché la copia non lo tocca.
 */
export async function duplicateQuote(
  actor: AuthUser,
  id: string,
): Promise<QuoteWithLines> {
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const source = await quoteRepo.findById(id);
  if (!source) throw new NotFoundError("Preventivo non trovato");

  const settings = await getSettings();
  const computed = await computeQuote(
    {
      issuedByUserId: source.issuedByUserId,
      taxRate: source.taxRate,
      discountAmount: source.discountAmount,
      lines: linesAsComputableInput(source.lines),
    },
    actor,
  );
  const number = await reserveQuoteNumber();
  const issueDate = new Date();
  const validUntil = addDays(issueDate, settings.quoteDefaultValidityDays);

  const created = await quoteRepo.createDuplicate(
    {
      ...computed,
      clientId: source.clientId,
      projectId: source.projectId ?? undefined,
      number,
      title: duplicateTitle(source.title),
      issueDate,
      validUntil,
      notes: source.notes ?? undefined,
      terms: source.terms ?? undefined,
      currency: source.currency,
      subtitle: source.subtitle,
      subject: source.subject,
      introHtml: source.introHtml,
      templateId: source.templateId,
      timelineItems: source.timelineItems,
      sectionsConfig: source.sectionsConfig,
      clauses: source.clauses.map((c) => ({
        position: c.position,
        title: c.title,
        bodyHtml: c.bodyHtml,
        sourceTemplateId: c.sourceTemplateId,
      })),
    },
    actor.id,
  );

  await writeAuditLog({
    userId: actor.id,
    action: "quote.duplicated",
    entityType: "Quote",
    entityId: created.id,
    after: { number: created.number, totalAmount: created.totalAmount, sourceId: source.id },
  });
  await recordTimelineEvent({
    entityType: "Quote",
    entityId: created.id,
    clientId: created.clientId,
    type: "quote_created",
    title: `Preventivo ${created.number} creato`,
    description: formatMoney(created.totalAmount),
    createdById: actor.id,
  });
  return created;
}

/**
 * Snapshot per l'audit: testata più il numero di righe, non l'oggetto intero.
 * Prima la entry registrava il solo `totalAmount` in `after`, senza `before`:
 * il registro diceva che un preventivo era cambiato ma non da cosa a cosa, e
 * il dettaglio mostrava ogni campo come "aggiunto".
 *
 * Fuori restano `lines` (nel diff sarebbe un blob JSON illeggibile: basta
 * sapere quante sono), i PDF (non sono dati del preventivo) e i campi
 * collaborativi `notes`/`terms`, che hanno già le loro entry `collab.edit` e
 * qui porterebbero interi blocchi di HTML dentro l'audit.
 *
 * `existing` e `updated` sono già in memoria: nessuna query in più.
 */
function quoteAuditSnapshot(q: QuoteWithLines) {
  return {
    number: q.number,
    title: q.title,
    status: q.status,
    clientId: q.clientId,
    projectId: q.projectId,
    issuedByUserId: q.issuedByUserId,
    issueDate: q.issueDate,
    validUntil: q.validUntil,
    subtotalAmount: q.subtotalAmount,
    discountAmount: q.discountAmount,
    taxAmount: q.taxAmount,
    totalAmount: q.totalAmount,
    currency: q.currency,
    // `?.`: il payload si costruisce fuori dal try/catch di writeAuditLog, e
    // la promessa è che l'audit non faccia mai fallire l'operazione principale.
    lines: q.lines?.length ?? 0,
  };
}

export async function updateQuote(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<QuoteWithLines> {
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const existing = await quoteRepo.findById(id);
  if (!existing) throw new NotFoundError("Preventivo non trovato");
  assertCanModifyAcceptedQuote(actor, existing.status);
  // Questo è l'aggiornamento del form classico: rimpiazza le righe con quelle
  // ricevute, che non portano descrizioni rich, deliverable né giornate. Su un
  // documento dell'editor cancellerebbe le fasi e le ricreerebbe spoglie — il
  // documento si modifica solo da `updateQuoteDocument`.
  if (existing.templateId !== QUOTE_TEMPLATE_LEGACY) {
    throw new ValidationError(
      "Questo preventivo usa l'editor del documento: si modifica da lì",
    );
  }
  const data = updateQuoteSchema.parse({
    ...(input as Record<string, unknown>),
    issuedByUserId:
      (input as CreateQuoteInput).issuedByUserId ?? existing.issuedByUserId,
  });
  // `updateQuoteSchema` esige il `clientId`, quindi il form classico lo rimanda
  // a ogni salvataggio: è un'assegnazione solo quando è diverso da quello che
  // il preventivo ha già.
  if (data.clientId !== existing.clientId) {
    await assertClientAssignable(actor, data.clientId);
  }
  // Solo se il progetto arriva nell'input: il form classico non lo manda, e un
  // cambio di cliente non deve restare bloccato da un collegamento che da lì
  // non si può togliere.
  await assertProjectOfClient(data.projectId, data.clientId);
  // Il nuovo emittente deve essere un membro dell'azienda (l'ex membro si cambia, non si sceglie).
  if (data.issuedByUserId && data.issuedByUserId !== existing.issuedByUserId && !(await userRepo.findById(data.issuedByUserId))) {
    throw new ValidationError("L'emittente non e' nell'azienda: scegline un altro");
  }
  const computed = await computeQuote(data, actor);

  await quoteRepo.replaceLinesAndUpdate(
    id,
    {
      ...computed,
      clientId: data.clientId,
      projectId: data.projectId,
      title: data.title,
      notes: data.notes,
      terms: data.terms,
      issueDate: data.issueDate ?? existing.issueDate ?? undefined,
      validUntil: data.validUntil ?? existing.validUntil ?? undefined,
    },
    actor.id,
    data.expectedUpdatedAt,
  );

  const updated = await quoteRepo.findById(id);
  await writeAuditLog({
    userId: actor.id,
    action: "quote.updated",
    entityType: "Quote",
    entityId: id,
    before: quoteAuditSnapshot(existing),
    after: updated ? quoteAuditSnapshot(updated) : undefined,
  });
  return updated!;
}

/**
 * Cambia emittente e/o creatore di un preventivo, di qualunque tipo (classico
 * o editor). Un nuovo emittente cambia il regime fiscale, quindi i totali si
 * ricalcolano dalle righe già salvate; il numero non cambia (è dell'azienda).
 */
export async function updateQuoteAttribution(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<QuoteWithLines> {
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const data = updateQuoteAttributionSchema.parse(input);
  const existing = await quoteRepo.findById(id);
  if (!existing) throw new NotFoundError("Preventivo non trovato");
  assertCanModifyAcceptedQuote(actor, existing.status);
  assertCanAttributeTo(actor, [
    { who: "L'emittente", userId: data.issuedByUserId, current: existing.issuedByUserId },
    { who: "Il creatore", userId: data.createdById, current: existing.createdById },
  ]);
  await assertUserInOrganization(data.issuedByUserId, "L'emittente");
  await assertUserInOrganization(data.createdById, "Il creatore");

  const issuerChanged =
    data.issuedByUserId !== undefined && data.issuedByUserId !== existing.issuedByUserId;
  let fiscal: Omit<ComputedQuote, "lines"> | undefined;
  if (issuerChanged) {
    const { lines, issuedByUserId, ...totals } = await computeQuote(
      {
        issuedByUserId: data.issuedByUserId,
        // Con l'emittente precedente forfettario l'aliquota salvata e' 0 per
        // REGIME, non per scelta: non va portata sul nuovo emittente. Omessa,
        // resolveTaxRate ripiega sul default di impostazioni (o su 0 se anche
        // il nuovo e' forfettario). Negli altri casi l'aliquota resta.
        taxRate: existing.issuerTaxRegime === "forfettario" ? undefined : existing.taxRate,
        discountAmount: existing.discountAmount,
        lines: linesAsComputableInput(existing.lines),
      },
      actor,
    );
    void lines;
    void issuedByUserId;
    fiscal = totals;
  }

  const updated = await quoteRepo.updateAttribution(
    id,
    {
      ...(issuerChanged ? { issuedByUserId: data.issuedByUserId } : {}),
      ...(data.createdById !== undefined ? { createdById: data.createdById } : {}),
      ...(fiscal ? { fiscal } : {}),
    },
    actor.id,
  );

  await writeAuditLog({
    userId: actor.id,
    action: "quote.attribution_changed",
    entityType: "Quote",
    entityId: id,
    before: { issuedByUserId: existing.issuedByUserId, createdById: existing.createdById },
    after: { issuedByUserId: updated.issuedByUserId, createdById: updated.createdById },
  });
  return updated;
}

/**
 * Righe già salvate riportate nella forma attesa dal calcolo (`null` →
 * `undefined`): servono quando l'editor cambia sconto o aliquota senza
 * rimandare le fasi — i totali vanno comunque ricalcolati, non lasciati
 * incoerenti con la testata appena scritta. Gli id sopravvivono, quindi il
 * diff-sync del repository aggiorna le righe esistenti invece di rifarle.
 */
export function linesAsComputableInput(lines: QuoteLineData[]): ComputableQuote["lines"] {
  return lines.map((l) => ({
    id: l.id,
    title: l.title,
    description: l.description ?? undefined,
    subtitle: l.subtitle ?? undefined,
    deliverable: l.deliverable ?? undefined,
    effortDays: l.effortDays ?? undefined,
    descriptionHtml: l.descriptionHtml ?? undefined,
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    taxRate: l.taxRate,
    discountAmount: l.discountAmount,
  }));
}

/**
 * Salvataggio del documento preventivo (editor): aggiornamento PARZIALE — si
 * scrive solo ciò che arriva. Fuori restano `notes`/`terms` (colonne
 * collaborative Yjs, mai scritte dai form: vedi `updateQuoteTexts`) e lo stato,
 * che ha il suo flusso.
 *
 * Nessun audit di default, di proposito: l'editor salva in automatico e ogni
 * battuta produrrebbe una entry, allagando il registro fino a rendere
 * illeggibili le operazioni che contano davvero (soldi, stati, permessi). La
 * traccia del CONTENUTO è la catena di QuoteVersion, che è immutabile e
 * ricostruisce il documento esattamente com'era. Le scritture DELIBERATE (il
 * tool dell'agente, che scrive a colpo unico) chiedono l'audit con
 * `opts.audit`: una entry compatta con i campi toccati e, per le sezioni, chiave
 * e stato acceso/spento prima e dopo.
 */
export async function updateQuoteDocument(
  actor: AuthUser,
  id: string,
  input: unknown,
  opts: { audit?: boolean } = {},
): Promise<QuoteWithLines> {
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const data = updateQuoteDocumentSchema.parse(input);
  const existing = await quoteRepo.findById(id);
  if (!existing) throw new NotFoundError("Preventivo non trovato");
  assertCanModifyAcceptedQuote(actor, existing.status);
  // Aggiornamento parziale: un `clientId` assente o vuoto non arriva fin qui
  // (`optStr` in quote.schema.ts), quindi c'è assegnazione solo quando arriva
  // valorizzato e diverso da quello attuale.
  if (data.clientId && data.clientId !== existing.clientId) {
    await assertClientAssignable(actor, data.clientId);
  }
  // Il progetto si verifica solo quando arriva (come nel form classico): deve
  // essere del cliente che il preventivo avrà dopo questo salvataggio.
  if (data.projectId) {
    await assertProjectOfClient(data.projectId, data.clientId || existing.clientId);
  }

  const persist: Parameters<typeof quoteRepo.updateDocument>[1] = {
    ...(data.clientId !== undefined ? { clientId: data.clientId } : {}),
    ...(data.projectId !== undefined ? { projectId: data.projectId } : {}),
    ...(data.title !== undefined ? { title: data.title } : {}),
    ...(data.subtitle !== undefined ? { subtitle: data.subtitle } : {}),
    ...(data.subject !== undefined ? { subject: data.subject } : {}),
    ...(data.templateId !== undefined ? { templateId: data.templateId } : {}),
    ...(data.issueDate !== undefined ? { issueDate: data.issueDate } : {}),
    ...(data.validUntil !== undefined ? { validUntil: data.validUntil } : {}),
    ...(data.introHtml !== undefined
      ? { introHtml: sanitizeOptionalQuoteHtml(data.introHtml) ?? null }
      : {}),
    ...(data.timelineItems !== undefined
      ? { timelineItems: data.timelineItems }
      : {}),
    ...(data.sectionsConfig !== undefined
      ? {
          // La chiave `contentHtml` si omette quando resta vuota dopo la
          // sanitizzazione: dentro una colonna Json un `undefined` non è un
          // valore, e una stringa vuota sarebbe una sezione fantasma.
          sectionsConfig: data.sectionsConfig.map(
            ({ contentHtml: raw, ...section }) => {
              const contentHtml = sanitizeOptionalQuoteHtml(raw);
              return contentHtml ? { ...section, contentHtml } : section;
            },
          ),
        }
      : {}),
    ...(data.clauses !== undefined
      ? {
          clauses: data.clauses.map((c) => ({
            ...(c.id ? { id: c.id } : {}),
            position: c.position,
            title: c.title,
            bodyHtml: sanitizeQuoteHtml(c.bodyHtml),
            sourceTemplateId: c.sourceTemplateId ?? null,
          })),
        }
      : {}),
  };

  // I totali si ricalcolano se cambia qualcosa che li determina: righe, sconto
  // di testata o aliquota. Quando le righe non arrivano si riparte da quelle
  // già salvate, così la testata non resta mai fuori sincrono coi totali.
  if (
    data.lines !== undefined ||
    data.discountAmount !== undefined ||
    data.taxRate !== undefined
  ) {
    const computed = await computeQuote(
      {
        issuedByUserId: existing.issuedByUserId,
        // L'aliquota già salvata è quella scelta per QUESTO preventivo: se
        // l'editor non la rimanda (autosave delle sole fasi) si conserva,
        // altrimenti resolveTaxRate ripiegherebbe sul default di impostazioni
        // sovrascrivendo un'aliquota personalizzata.
        taxRate: data.taxRate ?? existing.taxRate,
        discountAmount: data.discountAmount ?? existing.discountAmount,
        lines: data.lines ?? linesAsComputableInput(existing.lines),
      },
      actor,
    );
    Object.assign(persist, {
      subtotalAmount: computed.subtotalAmount,
      discountAmount: computed.discountAmount,
      taxRate: computed.taxRate,
      taxAmount: computed.taxAmount,
      totalAmount: computed.totalAmount,
      lines: computed.lines,
    });
  }

  // Il ritorno porta l'updatedAt fresco: è il token di concorrenza ottimistica
  // che l'editor rimanda al salvataggio successivo.
  const updated = await quoteRepo.updateDocument(id, persist, actor.id, data.expectedUpdatedAt);

  if (opts.audit) {
    const campi = Object.entries(data)
      .filter(([key, value]) => key !== "expectedUpdatedAt" && value !== undefined)
      .map(([key]) => key);
    const sezioni = (sections: QuoteWithLines["sectionsConfig"]) =>
      sections.map((sec) => ({ key: sec.key, enabled: sec.enabled }));
    await writeAuditLog({
      ...auditActor(actor),
      action: "quote.document_updated",
      entityType: "Quote",
      entityId: id,
      before: {
        number: existing.number,
        ...(data.sectionsConfig ? { sectionsConfig: sezioni(existing.sectionsConfig) } : {}),
        ...(persist.totalAmount !== undefined ? { totalAmount: existing.totalAmount } : {}),
      },
      after: {
        number: existing.number,
        campi,
        ...(data.sectionsConfig ? { sectionsConfig: sezioni(updated.sectionsConfig) } : {}),
        ...(persist.totalAmount !== undefined ? { totalAmount: updated.totalAmount } : {}),
      },
    });
  }
  return updated;
}

/**
 * Note e termini di un preventivo. Sono colonne collaborative (Yjs): il
 * documento dell'editor non le scrive mai, quindi hanno la loro funzione. La
 * scrittura da fuori è sicura quando nessuno ha il campo aperto dal vivo — il
 * sidecar riconcilia dalla colonna col contentHash — altrimenti il prossimo
 * salvataggio di chi lo sta digitando vince. "" svuota, assente = invariato.
 *
 * Il testo è HTML (la colonna lo è): si sanitizza come ogni campo rich-text.
 * Audit con le sole lunghezze prima/dopo: il contenuto ha già le entry `collab.edit`.
 */
export async function updateQuoteTexts(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<QuoteWithLines> {
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const data = updateQuoteTextsSchema.parse(input);
  const existing = await quoteRepo.findById(id);
  if (!existing) throw new NotFoundError("Preventivo non trovato");
  assertCanModifyAcceptedQuote(actor, existing.status);

  const clean = (value: string | undefined) =>
    value === undefined ? undefined : (sanitizeOptionalQuoteHtml(value) ?? null);
  const notes = clean(data.notes);
  const terms = clean(data.terms);
  const updated = await quoteRepo.updateTexts(
    id,
    {
      ...(notes !== undefined ? { notes } : {}),
      ...(terms !== undefined ? { terms } : {}),
    },
    actor.id,
  );

  const len = (value: string | null | undefined) => value?.length ?? 0;
  await writeAuditLog({
    ...auditActor(actor),
    action: "quote.texts_updated",
    entityType: "Quote",
    entityId: id,
    before: {
      number: existing.number,
      ...(notes !== undefined ? { notesLength: len(existing.notes) } : {}),
      ...(terms !== undefined ? { termsLength: len(existing.terms) } : {}),
    },
    after: {
      number: existing.number,
      ...(notes !== undefined ? { notesLength: len(updated.notes) } : {}),
      ...(terms !== undefined ? { termsLength: len(updated.terms) } : {}),
    },
  });
  return updated;
}

// --- Libreria clausole riutilizzabili (QuoteClauseTemplate) ---

export async function listQuoteClauseTemplates(
  actor: AuthUser,
  filters: { onlyActive?: boolean } = {},
): Promise<QuoteClauseTemplateData[]> {
  requirePermission(canReadQuotes(actor));
  return quoteRepo.listClauseTemplates(filters);
}

export async function createQuoteClauseTemplate(
  actor: AuthUser,
  input: unknown,
): Promise<QuoteClauseTemplateData> {
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const data = quoteClauseTemplateCreateSchema.parse(input);
  const created = await quoteRepo.createClauseTemplate(
    { ...data, bodyHtml: sanitizeQuoteHtml(data.bodyHtml) },
    actor.id,
  );
  await writeAuditLog({
    userId: actor.id,
    action: "quote_clause_template.created",
    entityType: "QuoteClauseTemplate",
    entityId: created.id,
    after: { title: created.title, isActive: created.isActive },
  });
  return created;
}

export async function updateQuoteClauseTemplate(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<QuoteClauseTemplateData> {
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const existing = await quoteRepo.findClauseTemplateById(id);
  if (!existing) throw new NotFoundError("Clausola non trovata");
  const data = quoteClauseTemplateUpdateSchema.parse(input);
  const updated = await quoteRepo.updateClauseTemplate(
    id,
    {
      ...data,
      ...(data.bodyHtml !== undefined
        ? { bodyHtml: sanitizeQuoteHtml(data.bodyHtml) }
        : {}),
    },
    actor.id,
  );
  await writeAuditLog({
    userId: actor.id,
    action: "quote_clause_template.updated",
    entityType: "QuoteClauseTemplate",
    entityId: id,
    before: { title: existing.title, isActive: existing.isActive },
    after: { title: updated.title, isActive: updated.isActive },
  });
  return updated;
}

/** Soft delete: la clausola esce dalla libreria, i preventivi che la usano no. */
export async function archiveQuoteClauseTemplate(
  actor: AuthUser,
  id: string,
): Promise<void> {
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const existing = await quoteRepo.findClauseTemplateById(id);
  if (!existing) throw new NotFoundError("Clausola non trovata");
  await quoteRepo.softDeleteClauseTemplate(id, actor.id);
  await writeAuditLog({
    userId: actor.id,
    action: "quote_clause_template.deleted",
    entityType: "QuoteClauseTemplate",
    entityId: id,
    before: { title: existing.title },
  });
}

export async function changeQuoteStatus(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<QuoteWithLines> {
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const existing = await quoteRepo.findById(id);
  if (!existing) throw new NotFoundError("Preventivo non trovato");
  const { status } = changeQuoteStatusSchema.parse(input);

  if (status !== existing.status && !QUOTE_TRANSITIONS[existing.status].includes(status)) {
    throw new InvalidStateTransitionError(
      `Non è possibile passare da "${statusLabel("quote", existing.status)}" a "${statusLabel("quote", status)}"`,
    );
  }

  const extra: { acceptedAt?: Date | null; rejectedAt?: Date | null } = {};
  if (status === "accepted") extra.acceptedAt = new Date();
  if (status === "rejected") extra.rejectedAt = new Date();

  await quoteRepo.changeStatus(id, status as QuoteStatus, extra, actor.id, existing.status);
  await writeAuditLog({
    userId: actor.id,
    action: "quote.status_changed",
    entityType: "Quote",
    entityId: id,
    before: { number: existing.number, status: existing.status },
    after: { number: existing.number, status },
  });
  await recordTimelineEvent({
    entityType: "Quote",
    entityId: id,
    clientId: existing.clientId,
    type: "quote_status_changed",
    title: `Preventivo ${existing.number}: stato ${statusLabel("quote", existing.status)} → ${statusLabel("quote", status)}`,
    createdById: actor.id,
  });
  return (await quoteRepo.findById(id))!;
}

export async function archiveQuote(
  actor: AuthUser,
  id: string,
): Promise<void> {
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const existing = await quoteRepo.findById(id);
  if (!existing) throw new NotFoundError("Preventivo non trovato");
  await quoteRepo.softDelete(id, actor.id);
}

/**
 * Eliminazione di una bozza MAI USCITA: stato draft, nessun PDF, nessuna
 * versione, nessun cambio di stato nella storia (un preventivo tornato in bozza
 * da "inviato" ha già circolato). È il solo caso in cui cancellare non
 * cancella storia commerciale; tutto il resto si chiude con un cambio di stato.
 * Soft delete come ovunque. Il numero NON si riusa: il buco resta, ed è scritto
 * nell'audit insieme al numero.
 */
export async function deleteDraftQuote(actor: AuthUser, id: string): Promise<QuoteWithLines> {
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const existing = await quoteRepo.findById(id);
  if (!existing) throw new NotFoundError("Preventivo non trovato");
  if (existing.status !== "draft") {
    throw new InvalidStateTransitionError(
      `Si eliminano solo le bozze: il preventivo è "${statusLabel("quote", existing.status)}". Cambia stato (es. annullato) invece di eliminarlo`,
    );
  }
  if (existing.pdfs.length > 0 || (await quoteRepo.listQuoteVersions(id)).length > 0) {
    throw new ConflictError(
      "Il preventivo ha già un PDF o una versione generata: non si elimina, annullalo cambiandone lo stato",
    );
  }
  if (await hasAuditEntry(id, "quote.status_changed")) {
    throw new ConflictError(
      "Il preventivo è già passato da altri stati (è stato inviato o accettato): non si elimina, annullalo cambiandone lo stato",
    );
  }
  await quoteRepo.softDelete(id, actor.id);
  await writeAuditLog({
    ...auditActor(actor),
    action: "quote.deleted",
    entityType: "Quote",
    entityId: id,
    before: {
      number: existing.number,
      title: existing.title,
      clientId: existing.clientId,
      totalAmount: existing.totalAmount,
    },
  });
  return existing;
}

export async function generateQuotePdfDocument(
  actor: AuthUser,
  id: string,
): Promise<QuotePdfData> {
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const quote = await quoteRepo.findById(id);
  if (!quote) throw new NotFoundError("Preventivo non trovato");
  assertCanModifyAcceptedQuote(actor, quote.status);

  const [client, settings] = await Promise.all([
    clientRepo.findById(quote.clientId),
    getSettings(),
  ]);
  const scope = numberingScopeFor(settings.invoicingMode, quote.issuedByUserId);
  // La lettera e' della persona: se non ha piu' una membership nell'azienda non c'e' nulla da stampare (il cambio di emittente resta possibile).
  if (scope !== ORGANIZATION_NUMBERING_SCOPE && !(await userRepo.findById(quote.issuedByUserId))) {
    throw new ValidationError("L'emittente non e' piu' nell'azienda: scegline un altro");
  }
  const issuer = await resolveFiscalIssuer(quote.issuedByUserId, scope);

  const bytes = await generateQuotePdf({
    number: quote.number,
    title: quote.title,
    issueDate: quote.issueDate,
    validUntil: quote.validUntil,
    currency: quote.currency,
    issuer: {
      displayName: issuer.letterhead.displayName,
      vatNumber: issuer.letterhead.vatNumber ?? undefined,
      taxCode: issuer.letterhead.taxCode ?? undefined,
      address: issuer.letterhead.address ?? undefined,
      email: issuer.letterhead.email ?? undefined,
    },
    client: {
      name: client?.name ?? "Cliente",
      vatNumber: client?.vatNumber,
      address: client?.addressLine1,
    },
    lines: quote.lines.map((l) => ({
      title: l.title,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      lineTotal: l.lineTotal,
    })),
    subtotalAmount: quote.subtotalAmount,
    discountAmount: quote.discountAmount,
    contributoPrevidenzialeAmount: quote.contributoPrevidenzialeAmount,
    taxAmount: quote.taxAmount,
    marcaDaBolloAmount: quote.marcaDaBolloAmount,
    totalAmount: quote.totalAmount,
    // Quote.notes è ora un campo rich-text collaborativo (HTML) — il PDF
    // (pdf-lib) disegna solo testo semplice, quindi lo si degrada qui, al
    // confine tra service e modulo PDF, per mantenere quote-pdf.ts di sola
    // presentazione (vedi htmlToPlainText). Quote.terms non è attualmente
    // disegnato nel PDF (generateQuotePdf non lo usa): lasciato come HTML,
    // andrà convertito allo stesso modo se un giorno verrà renderizzato.
    notes: htmlToPlainText(quote.notes),
    terms: quote.terms,
    brandName: settings.brandName,
  });

  const provider = createStorageProvider();
  const fileName = `${quote.number}.pdf`;
  const key = generateStorageKey(await currentOrganizationId(), "quote", fileName);
  await provider.put(key, Buffer.from(bytes), "application/pdf");

  const version = (await quoteRepo.latestPdfVersion(id)) + 1;
  const record = await quoteRepo.addPdf({
    quoteId: id,
    version,
    fileName,
    storageBackend: provider.backend,
    storageKey: key,
    fileSize: bytes.length,
    generatedById: actor.id,
  });
  return record;
}

export async function getQuotePdfDownload(
  actor: AuthUser,
  pdfId: string,
): Promise<{ fileName: string; data: Buffer }> {
  requirePermission(canReadQuotes(actor));
  const pdf = await quoteRepo.getPdf(pdfId);
  if (!pdf) throw new NotFoundError("PDF non trovato");

  // Il preventivo PRIMA dei byte, come in `getQuoteVersionPdfDownload`:
  // `getPdf` è un findUnique su QuotePdf e non sa niente dello stato del
  // preventivo, quindi senza questa riga archiviare un preventivo ne toglieva
  // le tracce dalla UI e lasciava scaricabile il documento a chi aveva il link.
  // La regola è una sola — "un preventivo archiviato non consegna documenti" —
  // e vale per entrambe le strade di download: quella legacy per-preventivo
  // (per `pdfId`) e quella per versione.
  const quote = await quoteRepo.findById(pdf.quoteId);
  if (!quote) throw new NotFoundError("Preventivo non trovato");

  const provider = createStorageProvider();
  const data = await provider.get(pdf.storageKey);
  return { fileName: pdf.fileName, data };
}
