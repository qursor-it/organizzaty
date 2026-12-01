import {
  PaymentStatus,
  type PaymentMethod,
  type Prisma,
} from "@/generated/prisma/client";
import { prisma, type DbClient } from "@/lib/db";
import { ConflictError } from "@/lib/errors";
import { sumMoney } from "@/lib/money";
import type {
  ListPaymentsQuery,
  PaginatedPayments,
  PaymentData,
} from "./payment.types";

type Row = Prisma.PaymentGetPayload<true>;

function mapPayment(row: Row): PaymentData {
  return { ...row, amount: row.amount.toNumber() };
}

export async function create(data: {
  clientId: string;
  invoiceId?: string | null;
  projectId?: string | null;
  amount: number;
  method: PaymentMethod;
  status: PaymentStatus;
  paymentDate?: Date | null;
  expectedDate?: Date | null;
  notes?: string | null;
  createdById: string | null;
}): Promise<PaymentData> {
  return mapPayment(await prisma.payment.create({ data }));
}

export async function update(
  id: string,
  data: Prisma.PaymentUpdateInput,
  expectedUpdatedAt?: Date,
): Promise<PaymentData> {
  const claimed = await prisma.payment.updateMany({
    where: { id, ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}) },
    data,
  });
  if (claimed.count === 0) {
    throw new ConflictError("Pagamento modificato da un altro utente: ricarica la pagina");
  }
  const row = await prisma.payment.findUniqueOrThrow({ where: { id } });
  return mapPayment(row);
}

/**
 * Porta un incasso da «atteso» a «ricevuto», solo se lo è ancora: la
 * condizione sullo stato rende la conferma atomica, così due conferme
 * contemporanee non generano due movimenti. Dentro la transazione di chi
 * crea il movimento.
 */
export async function markExpectedReceived(
  id: string,
  data: { paymentDate: Date; updatedById: string },
  db: DbClient = prisma,
): Promise<void> {
  const claimed = await db.payment.updateMany({
    where: { id, status: "expected", deletedAt: null },
    data: { status: "received", paymentDate: data.paymentDate, updatedById: data.updatedById },
  });
  if (claimed.count === 0) {
    throw new ConflictError("Incasso già confermato o modificato da un altro utente: ricarica la pagina");
  }
}

export async function findById(id: string): Promise<PaymentData | null> {
  const row = await prisma.payment.findFirst({ where: { id, deletedAt: null } });
  return row ? mapPayment(row) : null;
}

export async function softDelete(
  id: string,
  db: DbClient = prisma,
): Promise<PaymentData> {
  return mapPayment(
    await db.payment.update({
      where: { id },
      data: { deletedAt: new Date() },
    }),
  );
}

export async function setMovementId(
  id: string,
  moneyMovementId: string,
  db: DbClient = prisma,
): Promise<void> {
  await db.payment.update({ where: { id }, data: { moneyMovementId } });
}

/** Somma dei pagamenti `received` collegati a una fattura (non cancellati). */
export async function sumReceivedForInvoice(
  invoiceId: string,
  db: DbClient = prisma,
): Promise<number> {
  const rows = await db.payment.findMany({
    where: { invoiceId, status: PaymentStatus.received, deletedAt: null },
    select: { amount: true },
  });
  return sumMoney(rows.map((r) => r.amount.toNumber()));
}

function buildWhere(query: ListPaymentsQuery): Prisma.PaymentWhereInput {
  const where: Prisma.PaymentWhereInput = { deletedAt: null };
  if (query.status) where.status = query.status;
  if (query.clientId) where.clientId = query.clientId;
  if (query.invoiceId) where.invoiceId = query.invoiceId;
  return where;
}

/** Somma di amount per i pagamenti che soddisfano gli stessi filtri di `list`. */
export async function sumAmount(query: ListPaymentsQuery): Promise<number> {
  const where = buildWhere(query);
  const agg = await prisma.payment.aggregate({
    where,
    _sum: { amount: true },
  });
  return agg._sum.amount?.toNumber() ?? 0;
}

export async function list(
  query: ListPaymentsQuery,
): Promise<PaginatedPayments> {
  const where = buildWhere(query);

  const [rows, total] = await Promise.all([
    prisma.payment.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.payment.count({ where }),
  ]);

  // Join applicativo: nome cliente e conto su cui è stato incassato (dal
  // movimento generato quando il pagamento diventa "received").
  const clientIds = [...new Set(rows.map((r) => r.clientId))];
  const paymentIds = rows.map((r) => r.id);
  const [clients, movements] = await Promise.all([
    clientIds.length
      ? prisma.client.findMany({
          where: { id: { in: clientIds } },
          select: { id: true, name: true },
        })
      : [],
    paymentIds.length
      ? prisma.moneyMovement.findMany({
          // Solo il movimento in entrata: l'accantonamento tasse ha lo stesso paymentId
          // (accredito → conto tasse) e farebbe mostrare il conto tasse come conto di incasso.
          where: { paymentId: { in: paymentIds }, fromAccountId: null, deletedAt: null },
          select: { paymentId: true, toAccountId: true },
        })
      : [],
  ]);
  const clientName = new Map(clients.map((c) => [c.id, c.name]));
  const accountIdByPayment = new Map<string, string | null>();
  for (const m of movements) {
    if (m.paymentId) accountIdByPayment.set(m.paymentId, m.toAccountId);
  }
  const accountIds = [
    ...new Set(
      [...accountIdByPayment.values()].filter((x): x is string => Boolean(x)),
    ),
  ];
  // Solo conti aziendali: un incasso non va mai sul conto personale di
  // qualcuno, ma il filtro resta comunque difensivo anche qui.
  const accounts = accountIds.length
    ? await prisma.moneyAccount.findMany({
        where: { id: { in: accountIds }, ownerUserId: null },
        select: { id: true, name: true },
      })
    : [];
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));

  return {
    items: rows.map((r) => {
      const accId = accountIdByPayment.get(r.id) ?? null;
      return {
        ...mapPayment(r),
        clientName: clientName.get(r.clientId) ?? null,
        receivedAccountName: accId ? (accountName.get(accId) ?? null) : null,
      };
    }),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}
