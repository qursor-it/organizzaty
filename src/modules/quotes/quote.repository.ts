import {
  type Prisma,
  type QuoteStatus,
} from "@/generated/prisma/client";
import { prisma, transaction, type DbClient, type TxClient } from "@/lib/db";
import { ConflictError } from "@/lib/errors";
import type {
  ComputedQuote,
  ComputedQuoteLine,
  ListQuotesQuery,
  PaginatedQuotes,
  QuoteClauseData,
  QuoteClauseTemplateData,
  QuoteData,
  QuoteDocumentSnapshot,
  QuoteLineData,
  QuotePdfData,
  QuoteSectionConfig,
  QuoteTimelineItem,
  QuoteVersionData,
  QuoteWithLines,
} from "./quote.types";

type QuoteRow = Prisma.QuoteGetPayload<true>;
type LineRow = Prisma.QuoteLineGetPayload<true>;
type PdfRow = Prisma.QuotePdfGetPayload<true>;
type ClauseRow = Prisma.QuoteClauseGetPayload<true>;
type ClauseTemplateRow = Prisma.QuoteClauseTemplateGetPayload<true>;
type VersionRow = Prisma.QuoteVersionGetPayload<true>;

/**
 * Colonne Json non-null con default `[]`: il DB non contiene mai NULL, ma una
 * riga scritta a mano (o una futura forma diversa) non deve far esplodere la
 * lettura — quello che non è una lista torna lista vuota.
 */
function jsonArray<T>(value: Prisma.JsonValue): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/** Include condiviso da tutte le letture "preventivo completo". */
const quoteInclude = {
  lines: { orderBy: { position: "asc" } },
  pdfs: { orderBy: { version: "desc" } },
  clauses: { orderBy: { position: "asc" } },
} as const satisfies Prisma.QuoteInclude;

function mapQuote(row: QuoteRow): QuoteData {
  return {
    id: row.id,
    clientId: row.clientId,
    projectId: row.projectId,
    issuedByUserId: row.issuedByUserId,
    createdById: row.createdById,
    number: row.number,
    title: row.title,
    status: row.status,
    issueDate: row.issueDate,
    validUntil: row.validUntil,
    currency: row.currency,
    subtotalAmount: row.subtotalAmount.toNumber(),
    discountAmount: row.discountAmount.toNumber(),
    issuerTaxRegime: row.issuerTaxRegime,
    contributoPrevidenzialeRate: row.contributoPrevidenzialeRate.toNumber(),
    contributoPrevidenzialeAmount: row.contributoPrevidenzialeAmount.toNumber(),
    taxRate: row.taxRate.toNumber(),
    taxAmount: row.taxAmount.toNumber(),
    marcaDaBolloApplied: row.marcaDaBolloApplied,
    marcaDaBolloAmount: row.marcaDaBolloAmount.toNumber(),
    totalAmount: row.totalAmount.toNumber(),
    notes: row.notes,
    terms: row.terms,
    subtitle: row.subtitle,
    subject: row.subject,
    introHtml: row.introHtml,
    timelineItems: jsonArray<QuoteTimelineItem>(row.timelineItems),
    sectionsConfig: jsonArray<QuoteSectionConfig>(row.sectionsConfig),
    templateId: row.templateId,
    acceptedAt: row.acceptedAt,
    rejectedAt: row.rejectedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  };
}

function mapLine(row: LineRow): QuoteLineData {
  return {
    id: row.id,
    position: row.position,
    title: row.title,
    description: row.description,
    subtitle: row.subtitle,
    deliverable: row.deliverable,
    effortDays: row.effortDays?.toNumber() ?? null,
    descriptionHtml: row.descriptionHtml,
    quantity: row.quantity.toNumber(),
    unitPrice: row.unitPrice.toNumber(),
    taxRate: row.taxRate.toNumber(),
    discountAmount: row.discountAmount.toNumber(),
    lineTotal: row.lineTotal.toNumber(),
  };
}

function mapClause(row: ClauseRow): QuoteClauseData {
  return {
    id: row.id,
    quoteId: row.quoteId,
    position: row.position,
    title: row.title,
    bodyHtml: row.bodyHtml,
    sourceTemplateId: row.sourceTemplateId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapClauseTemplate(row: ClauseTemplateRow): QuoteClauseTemplateData {
  return {
    id: row.id,
    title: row.title,
    bodyHtml: row.bodyHtml,
    position: row.position,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  };
}

function mapVersion(row: VersionRow): QuoteVersionData {
  return {
    id: row.id,
    quoteId: row.quoteId,
    versionNumber: row.versionNumber,
    // Lo snapshot è scritto dal service in forma QuoteDocumentSnapshot: qui
    // si rilegge tale e quale (JSONB non porta con sé il tipo).
    snapshot: row.snapshot as unknown as QuoteDocumentSnapshot,
    templateId: row.templateId,
    assetManifest: (row.assetManifest ?? {}) as Record<string, unknown>,
    createdById: row.createdById,
    createdAt: row.createdAt,
  };
}

function mapPdf(row: PdfRow): QuotePdfData {
  return {
    id: row.id,
    version: row.version,
    fileName: row.fileName,
    fileSize: row.fileSize,
    createdAt: row.createdAt,
  };
}

export interface CreateQuotePersist extends ComputedQuote {
  clientId: string;
  projectId?: string;
  issuedByUserId: string;
  number: string;
  title?: string;
  issueDate: Date;
  validUntil?: Date;
  notes?: string;
  terms?: string;
  currency: string;
}

/** Campi del documento preventivo, tutti opzionali (aggiornamento parziale). */
export interface QuoteDocumentPersist {
  subtitle?: string | null;
  subject?: string | null;
  introHtml?: string | null;
  templateId?: string;
  timelineItems?: QuoteTimelineItem[];
  sectionsConfig?: QuoteSectionConfig[];
}

/**
 * Le colonne Json vanno passate a Prisma come `InputJsonValue`: il tipo
 * applicativo (array di oggetti) è già JSON-safe, serve solo il cast.
 */
function documentJsonFields(
  doc: QuoteDocumentPersist,
): Pick<Prisma.QuoteUncheckedUpdateInput, "timelineItems" | "sectionsConfig"> {
  return {
    ...(doc.timelineItems !== undefined
      ? { timelineItems: doc.timelineItems as unknown as Prisma.InputJsonValue }
      : {}),
    ...(doc.sectionsConfig !== undefined
      ? { sectionsConfig: doc.sectionsConfig as unknown as Prisma.InputJsonValue }
      : {}),
  };
}

export async function create(
  data: CreateQuotePersist,
  userId: string | null,
  createdById: string | null = userId,
): Promise<QuoteWithLines> {
  const { lines, ...quote } = data;
  const row = await prisma.quote.create({
    data: {
      clientId: quote.clientId,
      projectId: quote.projectId,
      issuedByUserId: quote.issuedByUserId,
      number: quote.number,
      title: quote.title,
      issueDate: quote.issueDate,
      validUntil: quote.validUntil,
      notes: quote.notes,
      terms: quote.terms,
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
      createdById,
      updatedById: userId,
      // In creazione l'id di riga non ha significato (serve solo al diff-sync
      // degli update): si azzera, così la chiave primaria resta del DB.
      lines: { create: lines.map((line) => ({ ...line, id: undefined })) },
    },
    include: quoteInclude,
  });
  return {
    ...mapQuote(row),
    lines: row.lines.map(mapLine),
    pdfs: [],
    clauses: row.clauses.map(mapClause),
  };
}

/**
 * Cambia emittente e/o creatore. Con il nuovo emittente arrivano anche regime
 * fiscale e totali ricalcolati (`fiscal`); le righe non si toccano.
 */
export async function updateAttribution(
  id: string,
  data: {
    issuedByUserId?: string;
    createdById?: string;
    fiscal?: Omit<ComputedQuote, "lines">;
  },
  userId: string | null,
): Promise<QuoteWithLines> {
  const { fiscal, ...fields } = data;
  await prisma.quote.update({
    where: { id },
    data: { ...fields, ...(fiscal ?? {}), updatedById: userId },
  });
  return (await findByIdRaw(id))!;
}

/** Dati per la copia di un preventivo: come `create()`, più i campi del documento e le clausole (senza id: sono nuove righe). */
export interface CreateQuoteDuplicatePersist extends ComputedQuote {
  clientId: string;
  projectId?: string;
  issuedByUserId: string;
  number: string;
  title: string | null;
  issueDate: Date;
  validUntil?: Date;
  notes?: string;
  terms?: string;
  currency: string;
  subtitle: string | null;
  subject: string | null;
  introHtml: string | null;
  templateId: string;
  timelineItems: QuoteTimelineItem[];
  sectionsConfig: QuoteSectionConfig[];
  clauses: Pick<QuoteClauseData, "position" | "title" | "bodyHtml" | "sourceTemplateId">[];
}

/**
 * Crea la copia di un preventivo: righe e clausole annidate nella stessa
 * `create()` di Prisma, già atomica di per sé (le scritture annidate girano
 * in un'unica transazione implicita, come in `create()` sopra — qui non
 * serve un `$transaction` esplicito perché non c'è, a differenza delle note,
 * nessun id generato a metà da riusare in un secondo passo).
 *
 * Non crea versioni, PDF né date di accettazione/rifiuto: la copia nasce
 * "draft" come un preventivo nuovo (default di schema), e quei fatti
 * appartengono solo all'originale.
 */
export async function createDuplicate(
  data: CreateQuoteDuplicatePersist,
  userId: string | null,
): Promise<QuoteWithLines> {
  const { lines, clauses, ...quote } = data;
  const row = await prisma.quote.create({
    data: {
      clientId: quote.clientId,
      projectId: quote.projectId,
      issuedByUserId: quote.issuedByUserId,
      number: quote.number,
      title: quote.title,
      issueDate: quote.issueDate,
      validUntil: quote.validUntil,
      notes: quote.notes,
      terms: quote.terms,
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
      subtitle: quote.subtitle,
      subject: quote.subject,
      introHtml: quote.introHtml,
      templateId: quote.templateId,
      timelineItems: quote.timelineItems as unknown as Prisma.InputJsonValue,
      sectionsConfig: quote.sectionsConfig as unknown as Prisma.InputJsonValue,
      createdById: userId,
      updatedById: userId,
      // Stesso azzeramento di `create()`: l'id di riga dell'originale non ha
      // significato per la copia, che ne genera di propri.
      lines: { create: lines.map((line) => ({ ...line, id: undefined })) },
      clauses: { create: clauses },
    },
    include: quoteInclude,
  });
  return {
    ...mapQuote(row),
    lines: row.lines.map(mapLine),
    pdfs: [],
    clauses: row.clauses.map(mapClause),
  };
}

/**
 * Sincronizza le righe per id invece di cancellarle e ricrearle: le righe
 * presenti nel payload con un id vengono aggiornate, quelle senza id create,
 * quelle omesse cancellate.
 *
 * Il delete+create precedente cambiava l'id a ogni salvataggio: con un editor
 * che salva in continuazione significava perdere il riferimento stabile della
 * riga a ogni battuta (e quindi anche la possibilità di fare un diff lato
 * client). Un id che non appartiene a questo preventivo è un conflitto, non
 * una riga nuova: non si scrive niente e si chiede di ricaricare.
 */
async function syncLines(
  tx: TxClient,
  quoteId: string,
  lines: ComputedQuoteLine[],
): Promise<void> {
  const existing = await tx.quoteLine.findMany({
    where: { quoteId },
    select: { id: true },
  });
  const existingIds = new Set(existing.map((r) => r.id));
  const incomingIds = lines
    .map((l) => l.id)
    .filter((lineId): lineId is string => Boolean(lineId));
  if (incomingIds.some((lineId) => !existingIds.has(lineId))) {
    throw new ConflictError(
      "Riga non appartenente al preventivo: ricarica la pagina",
    );
  }

  const keep = new Set(incomingIds);
  const toDelete = [...existingIds].filter((lineId) => !keep.has(lineId));
  if (toDelete.length > 0) {
    await tx.quoteLine.deleteMany({ where: { id: { in: toDelete } } });
  }
  for (const line of lines) {
    const { id: lineId, ...values } = line;
    if (lineId) {
      await tx.quoteLine.update({ where: { id: lineId }, data: values });
    } else {
      await tx.quoteLine.create({ data: { ...values, quoteId } });
    }
  }
}

/** Righe di clausola: stesso diff-sync per id delle righe di preventivo. */
async function syncClauses(
  tx: TxClient,
  quoteId: string,
  clauses: ClausePersist[],
): Promise<void> {
  const existing = await tx.quoteClause.findMany({
    where: { quoteId },
    select: { id: true },
  });
  const existingIds = new Set(existing.map((r) => r.id));
  const incomingIds = clauses
    .map((c) => c.id)
    .filter((clauseId): clauseId is string => Boolean(clauseId));
  if (incomingIds.some((clauseId) => !existingIds.has(clauseId))) {
    throw new ConflictError(
      "Clausola non appartenente al preventivo: ricarica la pagina",
    );
  }

  const keep = new Set(incomingIds);
  const toDelete = [...existingIds].filter((clauseId) => !keep.has(clauseId));
  if (toDelete.length > 0) {
    await tx.quoteClause.deleteMany({ where: { id: { in: toDelete } } });
  }
  for (const clause of clauses) {
    const { id: clauseId, ...values } = clause;
    if (clauseId) {
      await tx.quoteClause.update({ where: { id: clauseId }, data: values });
    } else {
      await tx.quoteClause.create({ data: { ...values, quoteId } });
    }
  }
}

/** Clausola nella forma pronta per la persistenza (id = clausola esistente). */
export interface ClausePersist {
  id?: string;
  position: number;
  title: string;
  bodyHtml: string;
  sourceTemplateId?: string | null;
}

export async function replaceLinesAndUpdate(
  id: string,
  data: ComputedQuote &
    QuoteDocumentPersist & {
      clientId?: string;
      projectId?: string;
      title?: string;
      notes?: string;
      terms?: string;
      issueDate?: Date;
      validUntil?: Date;
      /** Omesse = clausole invariate; lista (anche vuota) = sincronizzate. */
      clauses?: ClausePersist[];
    },
  userId: string | null,
  expectedUpdatedAt?: Date,
): Promise<QuoteWithLines> {
  const { lines, clauses, timelineItems, sectionsConfig, ...fields } = data;
  await transaction(async (tx) => {
    // Write guardata (claim): se expectedUpdatedAt non combacia più (modifica
    // concorrente), rollback totale — le righe esistenti non vengono toccate.
    const claimed = await tx.quote.updateMany({
      where: {
        id,
        ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}),
      },
      data: {
        ...fields,
        ...documentJsonFields({ timelineItems, sectionsConfig }),
        updatedById: userId,
      },
    });
    if (claimed.count === 0) {
      throw new ConflictError(
        "Preventivo modificato da un altro utente: ricarica la pagina",
      );
    }
    await syncLines(tx, id, lines);
    if (clauses) await syncClauses(tx, id, clauses);
  });
  const row = await findByIdRaw(id);
  return row!;
}

/**
 * Aggiornamento del solo documento: stessa write guardata di
 * `replaceLinesAndUpdate`, ma righe e clausole sono opzionali — l'editor salva
 * anche solo la testata (titolo, oggetto, timeline...) senza rimandare le fasi.
 */
export async function updateDocument(
  id: string,
  data: QuoteDocumentPersist & {
    clientId?: string;
    projectId?: string | null;
    title?: string | null;
    issueDate?: Date | null;
    validUntil?: Date | null;
    subtotalAmount?: number;
    discountAmount?: number;
    taxRate?: number;
    taxAmount?: number;
    totalAmount?: number;
    lines?: ComputedQuoteLine[];
    clauses?: ClausePersist[];
  },
  userId: string | null,
  expectedUpdatedAt?: Date,
): Promise<QuoteWithLines> {
  const { lines, clauses, timelineItems, sectionsConfig, ...fields } = data;
  await transaction(async (tx) => {
    const claimed = await tx.quote.updateMany({
      where: {
        id,
        ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}),
      },
      data: {
        ...fields,
        ...documentJsonFields({ timelineItems, sectionsConfig }),
        updatedById: userId,
      },
    });
    if (claimed.count === 0) {
      throw new ConflictError(
        "Preventivo modificato da un altro utente: ricarica la pagina",
      );
    }
    if (lines) await syncLines(tx, id, lines);
    if (clauses) await syncClauses(tx, id, clauses);
  });
  return (await findByIdRaw(id))!;
}

async function findByIdRaw(id: string): Promise<QuoteWithLines | null> {
  const row = await prisma.quote.findFirst({
    where: { id, deletedAt: null },
    include: quoteInclude,
  });
  if (!row) return null;
  return {
    ...mapQuote(row),
    lines: row.lines.map(mapLine),
    pdfs: row.pdfs.map(mapPdf),
    clauses: row.clauses.map(mapClause),
  };
}

export const findById = findByIdRaw;

/**
 * Cambia stato solo se lo stato attuale in DB è ancora `expectedCurrent`
 * (write guardata, pattern claimPending): se un'altra richiesta concorrente
 * ha già cambiato lo stato, `count` è 0 e si lancia ConflictError invece di
 * sovrascrivere silenziosamente (es. doppia fatturazione dello stesso
 * preventivo "accepted").
 */
export async function changeStatus(
  id: string,
  status: QuoteStatus,
  extra: { acceptedAt?: Date | null; rejectedAt?: Date | null },
  userId: string | null,
  expectedCurrent: QuoteStatus,
  db: DbClient = prisma,
): Promise<QuoteData> {
  const result = await db.quote.updateMany({
    where: { id, status: expectedCurrent, deletedAt: null },
    data: { status, ...extra, updatedById: userId },
  });
  if (result.count === 0) {
    throw new ConflictError("Stato cambiato da un altro utente, ricarica la pagina");
  }
  const row = await db.quote.findUniqueOrThrow({ where: { id } });
  return mapQuote(row);
}

/** Note e termini (colonne collaborative): scrittura diretta, "null" li svuota. */
export async function updateTexts(
  id: string,
  data: { notes?: string | null; terms?: string | null },
  userId: string | null,
): Promise<QuoteWithLines> {
  await prisma.quote.update({ where: { id }, data: { ...data, updatedById: userId } });
  return (await findByIdRaw(id))!;
}

export async function softDelete(
  id: string,
  userId: string | null,
): Promise<QuoteData> {
  const row = await prisma.quote.update({
    where: { id },
    data: { deletedAt: new Date(), updatedById: userId },
  });
  return mapQuote(row);
}

// Quote ha relazione Prisma verso Client: la ricerca per nome cliente è un
// filtro sulla relazione, niente round-trip preliminare.
function searchOr(search: string): NonNullable<Prisma.QuoteWhereInput["OR"]> {
  return [
    { number: { contains: search, mode: "insensitive" } },
    { title: { contains: search, mode: "insensitive" } },
    { client: { name: { contains: search, mode: "insensitive" } } },
  ];
}

function buildWhere(query: ListQuotesQuery): Prisma.QuoteWhereInput {
  const where: Prisma.QuoteWhereInput = { deletedAt: null };
  if (query.status) where.status = query.status;
  if (query.clientId) where.clientId = query.clientId;
  if (query.projectId) where.projectId = query.projectId;
  if (query.search) where.OR = searchOr(query.search);
  return where;
}

export async function list(query: ListQuotesQuery): Promise<PaginatedQuotes> {
  const where = buildWhere(query);
  const dir = query.dir ?? (query.sort === "client" ? "asc" : "desc");
  const orderBy: Prisma.QuoteOrderByWithRelationInput =
    query.sort === "client" ? { client: { name: dir } } : { createdAt: dir };

  const listSelect = {
    id: true, number: true, clientId: true, title: true,
    totalAmount: true, validUntil: true, status: true, currency: true,
  } as const;

  const [rows, total] = await Promise.all([
    prisma.quote.findMany({
      where,
      orderBy,
      select: listSelect,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.quote.count({ where }),
  ]);
  return {
    items: rows.map((r) => ({
      ...r,
      totalAmount: r.totalAmount.toNumber(),
    })),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

// Stati "negativi": il preventivo non porterà fatturato, non ha senso
// includerlo nel totale di riepilogo se non è stato filtrato esplicitamente.
const NEGATIVE_STATUSES: QuoteStatus[] = ["rejected", "expired", "cancelled"];

/** Somma di totalAmount per i preventivi che soddisfano gli stessi filtri di `list`,
 * esclusi gli stati negativi quando non è stato scelto uno stato specifico. */
export async function sumTotalAmount(query: ListQuotesQuery): Promise<number> {
  const where = buildWhere(query);
  if (!query.status) where.status = { notIn: NEGATIVE_STATUSES };
  const agg = await prisma.quote.aggregate({
    where,
    _sum: { totalAmount: true },
  });
  return agg._sum.totalAmount?.toNumber() ?? 0;
}

/**
 * Filtri dei totali di riepilogo della lista: gli stessi di `list` tranne lo
 * stato, che qui è fissato dal totale stesso (accettati / fatturati).
 */
export type QuoteSumFilters = Pick<ListQuotesQuery, "search" | "clientId">;

function sumWhere(
  status: Prisma.QuoteWhereInput["status"],
  filters: QuoteSumFilters,
): Prisma.QuoteWhereInput {
  const where: Prisma.QuoteWhereInput = { deletedAt: null, status };
  if (filters.clientId) where.clientId = filters.clientId;
  if (filters.search) where.OR = searchOr(filters.search);
  return where;
}

/**
 * Somma dei preventivi da fatturare: solo gli accettati. Bozze e inviati non
 * contano, il cliente non ha ancora detto di sì.
 */
export async function sumAcceptedAmount(
  filters: QuoteSumFilters = {},
): Promise<number> {
  const agg = await prisma.quote.aggregate({
    where: sumWhere("accepted", filters),
    _sum: { totalAmount: true },
  });
  return agg._sum.totalAmount?.toNumber() ?? 0;
}

/** Somma dei preventivi già fatturati. */
export async function sumInvoicedAmount(
  filters: QuoteSumFilters = {},
): Promise<number> {
  const agg = await prisma.quote.aggregate({
    where: sumWhere("invoiced", filters),
    _sum: { totalAmount: true },
  });
  return agg._sum.totalAmount?.toNumber() ?? 0;
}

export async function latestPdfVersion(quoteId: string): Promise<number> {
  const row = await prisma.quotePdf.findFirst({
    where: { quoteId },
    orderBy: { version: "desc" },
    select: { version: true },
  });
  return row?.version ?? 0;
}

export async function addPdf(
  data: {
    quoteId: string;
    version: number;
    fileName: string;
    storageBackend: string;
    storageKey: string;
    fileSize: number;
    generatedById: string | null;
    /**
     * Versione del documento da cui è stato reso il PDF. Assente per il PDF
     * legacy per-preventivo, che non nasce da una QuoteVersion.
     */
    quoteVersionId?: string | null;
  },
  db: DbClient = prisma,
): Promise<QuotePdfData> {
  return mapPdf(await db.quotePdf.create({ data }));
}

export async function getPdf(id: string) {
  return prisma.quotePdf.findUnique({ where: { id } });
}

/** PDF di una versione specifica: `(quoteId, version)` è unico a livello DB. */
export async function getPdfByVersion(quoteId: string, version: number) {
  return prisma.quotePdf.findUnique({
    where: { quoteId_version: { quoteId, version } },
  });
}

// --- Libreria clausole (QuoteClauseTemplate) ---

/** Clausole della libreria, non cancellate, ordinate come si mostrano in UI. */
export async function listClauseTemplates(
  filters: { onlyActive?: boolean } = {},
): Promise<QuoteClauseTemplateData[]> {
  const rows = await prisma.quoteClauseTemplate.findMany({
    where: {
      deletedAt: null,
      ...(filters.onlyActive ? { isActive: true } : {}),
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(mapClauseTemplate);
}

export async function findClauseTemplateById(
  id: string,
): Promise<QuoteClauseTemplateData | null> {
  const row = await prisma.quoteClauseTemplate.findFirst({
    where: { id, deletedAt: null },
  });
  return row ? mapClauseTemplate(row) : null;
}

export async function createClauseTemplate(
  data: { title: string; bodyHtml: string; position: number; isActive: boolean },
  userId: string | null,
): Promise<QuoteClauseTemplateData> {
  const row = await prisma.quoteClauseTemplate.create({
    data: { ...data, createdById: userId, updatedById: userId },
  });
  return mapClauseTemplate(row);
}

export async function updateClauseTemplate(
  id: string,
  data: Partial<{
    title: string;
    bodyHtml: string;
    position: number;
    isActive: boolean;
  }>,
  userId: string | null,
): Promise<QuoteClauseTemplateData> {
  const row = await prisma.quoteClauseTemplate.update({
    where: { id },
    data: { ...data, updatedById: userId },
  });
  return mapClauseTemplate(row);
}

export async function softDeleteClauseTemplate(
  id: string,
  userId: string | null,
): Promise<QuoteClauseTemplateData> {
  const row = await prisma.quoteClauseTemplate.update({
    where: { id },
    data: { deletedAt: new Date(), updatedById: userId },
  });
  return mapClauseTemplate(row);
}

// --- Versioni del documento (QuoteVersion) ---

/**
 * Prossimo numero di versione (max + 1). Va chiamato dentro la stessa
 * transazione che inserisce la versione: l'unicità vera resta comunque
 * `@@unique([quoteId, versionNumber])` a livello DB.
 */
export async function nextVersionNumber(
  quoteId: string,
  db: DbClient = prisma,
): Promise<number> {
  const row = await db.quoteVersion.findFirst({
    where: { quoteId },
    orderBy: { versionNumber: "desc" },
    select: { versionNumber: true },
  });
  return (row?.versionNumber ?? 0) + 1;
}

export async function createQuoteVersion(
  data: {
    quoteId: string;
    versionNumber: number;
    snapshot: QuoteDocumentSnapshot;
    templateId: string;
    assetManifest?: Record<string, unknown>;
    createdById: string | null;
  },
  db: DbClient = prisma,
): Promise<QuoteVersionData> {
  const row = await db.quoteVersion.create({
    data: {
      quoteId: data.quoteId,
      versionNumber: data.versionNumber,
      snapshot: data.snapshot as unknown as Prisma.InputJsonValue,
      templateId: data.templateId,
      assetManifest: (data.assetManifest ?? {}) as Prisma.InputJsonValue,
      createdById: data.createdById,
    },
  });
  return mapVersion(row);
}

/**
 * Elimina DAVVERO una versione, ma solo se non ha un PDF. Serve unicamente ad
 * annullare una generazione non riuscita (vedi `discardUnprintedVersion` in
 * quote-version.service.ts, dove sta la giustificazione dell'hard delete): una
 * versione con il suo PDF è un documento che può essere già dal cliente e non
 * si tocca mai. Restituisce quante righe ha tolto (0 o 1).
 */
export async function deleteUnprintedQuoteVersion(
  id: string,
  db: DbClient = prisma,
): Promise<number> {
  const { count } = await db.quoteVersion.deleteMany({
    where: { id, pdf: { is: null } },
  });
  return count;
}

/** Versioni di un preventivo, dalla più recente. */
export async function listQuoteVersions(
  quoteId: string,
): Promise<QuoteVersionData[]> {
  const rows = await prisma.quoteVersion.findMany({
    where: { quoteId },
    orderBy: { versionNumber: "desc" },
  });
  return rows.map(mapVersion);
}

/**
 * Versioni con il PDF collegato, dalla più recente. Lo snapshot NON viene
 * letto: l'elenco mostra numero, data e stato del PDF, e un documento
 * congelato pesa quanto tutto il preventivo.
 */
export async function listQuoteVersionsWithPdf(quoteId: string): Promise<
  {
    id: string;
    versionNumber: number;
    templateId: string;
    createdAt: Date;
    createdById: string | null;
    pdf: { id: string; fileName: string; fileSize: number } | null;
  }[]
> {
  const rows = await prisma.quoteVersion.findMany({
    where: { quoteId },
    orderBy: { versionNumber: "desc" },
    select: {
      id: true,
      versionNumber: true,
      templateId: true,
      createdAt: true,
      createdById: true,
      pdf: { select: { id: true, fileName: true, fileSize: true } },
    },
  });
  return rows.map((row) => ({ ...row, pdf: row.pdf ?? null }));
}

/** Una versione, ricercata anche per quoteId: un id da solo non basta a autorizzare. */
export async function getQuoteVersion(
  quoteId: string,
  versionId: string,
): Promise<QuoteVersionData | null> {
  const row = await prisma.quoteVersion.findFirst({
    where: { id: versionId, quoteId },
  });
  return row ? mapVersion(row) : null;
}

/** PDF di una versione, via la FK `@unique` che li lega davvero. */
export async function getPdfForVersion(quoteVersionId: string) {
  return prisma.quotePdf.findUnique({ where: { quoteVersionId } });
}

/**
 * Aggiorna il SOLO `assetManifest` di una versione.
 *
 * È l'unica scrittura ammessa su una riga QuoteVersion dopo l'inserimento, e
 * non incrina l'immutabilità: il manifest è metadato operativo (quali byte
 * sono stati davvero copiati e quanto pesano), non contenuto del documento —
 * che vive tutto in `snapshot`.
 */
export async function updateVersionAssetManifest(
  versionId: string,
  assetManifest: Record<string, unknown>,
  db: DbClient = prisma,
): Promise<void> {
  await db.quoteVersion.update({
    where: { id: versionId },
    data: { assetManifest: assetManifest as Prisma.InputJsonValue },
  });
}
