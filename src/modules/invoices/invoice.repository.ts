import { type InvoiceStatus, type Prisma } from "@/generated/prisma/client";
import { prisma, type DbClient, transaction } from "@/lib/db";
import { ConflictError } from "@/lib/errors";
import type {
  ComputedInvoice,
  InvoiceData,
  InvoiceLineData,
  InvoiceWithLines,
  ListInvoicesQuery,
  PaginatedInvoices,
} from "./invoice.types";

type InvoiceRow = Prisma.InvoiceGetPayload<true>;
type LineRow = Prisma.InvoiceLineGetPayload<true>;

function mapInvoice(row: InvoiceRow): InvoiceData {
  return {
    id: row.id,
    clientId: row.clientId,
    projectId: row.projectId,
    quoteId: row.quoteId,
    issuedByUserId: row.issuedByUserId,
    numberingScope: row.numberingScope,
    number: row.number,
    status: row.status,
    issueDate: row.issueDate,
    dueDate: row.dueDate,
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
    paidAmount: row.paidAmount.toNumber(),
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  };
}

function mapLine(row: LineRow): InvoiceLineData {
  return {
    id: row.id,
    position: row.position,
    title: row.title,
    description: row.description,
    quantity: row.quantity.toNumber(),
    unitPrice: row.unitPrice.toNumber(),
    taxRate: row.taxRate.toNumber(),
    discountAmount: row.discountAmount.toNumber(),
    lineTotal: row.lineTotal.toNumber(),
  };
}

export interface CreateInvoicePersist extends ComputedInvoice {
  clientId: string;
  projectId?: string;
  quoteId?: string;
  /** Chi possiede la numerazione: l'emittente (professionista) oppure "organization" (azienda). */
  numberingScope: string;
  number: string;
  issueDate: Date;
  dueDate?: Date;
  notes?: string;
  currency: string;
}

export async function create(
  data: CreateInvoicePersist,
  userId: string | null,
  db: DbClient = prisma,
): Promise<InvoiceWithLines> {
  const { lines, issuedByUserId, ...inv } = data;
  const row = await db.invoice.create({
    data: {
      clientId: inv.clientId,
      projectId: inv.projectId,
      quoteId: inv.quoteId,
      issuedByUserId,
      numberingScope: inv.numberingScope,
      number: inv.number,
      issueDate: inv.issueDate,
      dueDate: inv.dueDate,
      notes: inv.notes,
      currency: inv.currency,
      subtotalAmount: inv.subtotalAmount,
      discountAmount: inv.discountAmount,
      issuerTaxRegime: inv.issuerTaxRegime,
      contributoPrevidenzialeRate: inv.contributoPrevidenzialeRate,
      contributoPrevidenzialeAmount: inv.contributoPrevidenzialeAmount,
      taxRate: inv.taxRate,
      taxAmount: inv.taxAmount,
      marcaDaBolloApplied: inv.marcaDaBolloApplied,
      marcaDaBolloAmount: inv.marcaDaBolloAmount,
      totalAmount: inv.totalAmount,
      createdById: userId,
      updatedById: userId,
      lines: { create: lines },
    },
    include: { lines: { orderBy: { position: "asc" } } },
  });
  return { ...mapInvoice(row), lines: row.lines.map(mapLine) };
}

export async function replaceLinesAndUpdate(
  id: string,
  data: ComputedInvoice & {
    notes?: string;
    issueDate?: Date;
    dueDate?: Date;
  },
  userId: string | null,
  expectedUpdatedAt?: Date,
): Promise<void> {
  const { lines, issuedByUserId: _ignore, ...fields } = data;
  void _ignore;
  await transaction(async (tx) => {
    // Write guardata (claim): se expectedUpdatedAt non combacia più (modifica
    // concorrente), rollback totale — le righe esistenti non vengono toccate.
    const claimed = await tx.invoice.updateMany({
      where: {
        id,
        ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}),
      },
      data: { ...fields, updatedById: userId },
    });
    if (claimed.count === 0) {
      throw new ConflictError(
        "Fattura modificata da un altro utente: ricarica la pagina",
      );
    }
    await tx.invoiceLine.deleteMany({ where: { invoiceId: id } });
    await tx.invoice.update({ where: { id }, data: { lines: { create: lines } } });
  });
}

export async function findById(
  id: string,
  db: DbClient = prisma,
): Promise<InvoiceWithLines | null> {
  const row = await db.invoice.findFirst({
    where: { id, deletedAt: null },
    include: { lines: { orderBy: { position: "asc" } } },
  });
  if (!row) return null;
  return { ...mapInvoice(row), lines: row.lines.map(mapLine) };
}

/**
 * Cambia stato solo se lo stato attuale in DB è ancora `expectedCurrent`
 * (write guardata, pattern claimPending in call-proposal.repository.ts):
 * se un'altra richiesta concorrente ha già cambiato lo stato, `count` è 0 e
 * si lancia ConflictError invece di sovrascrivere silenziosamente.
 */
export async function changeStatus(
  id: string,
  status: InvoiceStatus,
  userId: string | null,
  expectedCurrent: InvoiceStatus,
  db: DbClient = prisma,
): Promise<InvoiceData> {
  const result = await db.invoice.updateMany({
    where: { id, status: expectedCurrent, deletedAt: null },
    data: { status, updatedById: userId },
  });
  if (result.count === 0) {
    throw new ConflictError("Stato cambiato da un altro utente, ricarica la pagina");
  }
  const row = await db.invoice.findUniqueOrThrow({ where: { id } });
  return mapInvoice(row);
}

export async function softDelete(
  id: string,
  userId: string | null,
  db: DbClient = prisma,
): Promise<InvoiceData> {
  return mapInvoice(
    await db.invoice.update({
      where: { id },
      data: { deletedAt: new Date(), updatedById: userId },
    }),
  );
}

/** Collega un preventivo a una fattura esistente, senza toccare righe/importi. */
export async function linkQuote(
  id: string,
  quoteId: string,
  userId: string | null,
  db: DbClient = prisma,
): Promise<InvoiceData> {
  const row = await db.invoice.update({
    where: { id },
    data: { quoteId, updatedById: userId },
  });
  return mapInvoice(row);
}

/** Aggiorna l'importo pagato e lo stato derivato (chiamato dal modulo Pagamenti). */
export async function setPaidAmount(
  id: string,
  paidAmount: number,
  status: InvoiceStatus,
  db: DbClient = prisma,
): Promise<void> {
  await db.invoice.update({
    where: { id },
    data: { paidAmount, status },
  });
}

// Invoice ha relazione Prisma verso Client: la ricerca per nome cliente è
// un filtro sulla relazione, niente round-trip preliminare.
function buildWhere(query: ListInvoicesQuery): Prisma.InvoiceWhereInput {
  const where: Prisma.InvoiceWhereInput = { deletedAt: null };
  if (query.status) where.status = query.status;
  if (query.clientId) where.clientId = query.clientId;
  if (query.quoteId) where.quoteId = query.quoteId;
  if (query.projectId) where.projectId = query.projectId;
  if (query.search) {
    where.OR = [
      { number: { contains: query.search, mode: "insensitive" } },
      { client: { name: { contains: query.search, mode: "insensitive" } } },
    ];
  }
  return where;
}

export async function list(
  query: ListInvoicesQuery,
): Promise<PaginatedInvoices> {
  const where = buildWhere(query);
  const dir = query.dir ?? (query.sort === "client" ? "asc" : "desc");
  const orderBy: Prisma.InvoiceOrderByWithRelationInput =
    query.sort === "client" ? { client: { name: dir } } : { createdAt: dir };

  const listSelect = {
    id: true, number: true, clientId: true,
    totalAmount: true, paidAmount: true, dueDate: true, status: true,
    currency: true,
  } as const;

  const [rows, total] = await Promise.all([
    prisma.invoice.findMany({
      where,
      orderBy,
      select: listSelect,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.invoice.count({ where }),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.id,
      number: r.number,
      clientId: r.clientId,
      totalAmount: r.totalAmount.toNumber(),
      paidAmount: r.paidAmount.toNumber(),
      dueDate: r.dueDate,
      status: r.status,
      currency: r.currency,
    })),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/**
 * Id dei preventivi che hanno almeno una fattura attiva. Serve al confronto
 * "preventivi accettati senza fattura": l'alternativa è una query per
 * preventivo, il pattern che l'esperienza degli agenti ha già dimostrato
 * fragile su liste lunghe.
 */
export async function listQuoteIdsWithInvoices(): Promise<string[]> {
  const rows = await prisma.invoice.findMany({
    where: { deletedAt: null, quoteId: { not: null } },
    select: { quoteId: true },
    distinct: ["quoteId"],
  });
  return rows.flatMap((r) => (r.quoteId ? [r.quoteId] : []));
}

// "Annullata" è l'unico stato che non rappresenta soldi da incassare: si
// esclude dal riepilogo di default, salvo filtro esplicito su quello stato.
const NEGATIVE_STATUSES: InvoiceStatus[] = ["cancelled"];

// Per l'obiettivo di fatturato conta solo lo stato "pulito": emessa o pagata.
// Bozze (non ancora reali), parzialmente pagate, scadute e annullate restano
// escluse — sono casi che richiedono attenzione, non fatturato consolidato.
const REVENUE_STATUSES: InvoiceStatus[] = ["issued", "paid"];

/** Somma di totalAmount per le fatture emesse o pagate (esclude bozze, parziali, scadute, annullate). */
export async function sumIssuedOrPaidAmount(): Promise<number> {
  const agg = await prisma.invoice.aggregate({
    where: { deletedAt: null, status: { in: REVENUE_STATUSES } },
    _sum: { totalAmount: true },
  });
  return agg._sum.totalAmount?.toNumber() ?? 0;
}

/** Somma di totalAmount/paidAmount per le fatture che soddisfano i filtri di `list`. */
export async function sumAmounts(
  query: ListInvoicesQuery,
): Promise<{ totalAmount: number; paidAmount: number }> {
  const where = buildWhere(query);
  if (!query.status) where.status = { notIn: NEGATIVE_STATUSES };
  const agg = await prisma.invoice.aggregate({
    where,
    _sum: { totalAmount: true, paidAmount: true },
  });
  return {
    totalAmount: agg._sum.totalAmount?.toNumber() ?? 0,
    paidAmount: agg._sum.paidAmount?.toNumber() ?? 0,
  };
}

/**
 * Quante fatture sono state create nell'intervallo, in qualunque stato e anche
 * cancellate (soft delete): il numero si riserva alla creazione e non torna
 * indietro. Con `numberingScope` conta solo quelle di quell'ambito.
 */
export async function countCreatedBetween(
  from: Date,
  to: Date,
  db: DbClient = prisma,
  numberingScope?: string,
): Promise<number> {
  return db.invoice.count({
    where: { createdAt: { gte: from, lt: to }, ...(numberingScope ? { numberingScope } : {}) },
  });
}
