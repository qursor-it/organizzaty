import { type Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import type {
  CreateRecurringIncomeInput,
  ListRecurringIncomesQuery,
  PaginatedRecurringIncomes,
  RecurringIncomeData,
} from "./recurring-income.types";

type Row = Prisma.RecurringIncomeGetPayload<true>;

function mapIncome(row: Row): RecurringIncomeData {
  return { ...row, amount: row.amount.toNumber() };
}

export async function create(
  data: CreateRecurringIncomeInput & { createdById: string | null },
): Promise<RecurringIncomeData> {
  return mapIncome(await prisma.recurringIncome.create({ data }));
}

export async function update(
  id: string,
  data: Prisma.RecurringIncomeUpdateInput,
): Promise<RecurringIncomeData> {
  return mapIncome(await prisma.recurringIncome.update({ where: { id }, data }));
}

export async function softDelete(id: string): Promise<RecurringIncomeData> {
  return mapIncome(
    await prisma.recurringIncome.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    }),
  );
}

export async function findById(id: string): Promise<RecurringIncomeData | null> {
  const row = await prisma.recurringIncome.findFirst({ where: { id, deletedAt: null } });
  return row ? mapIncome(row) : null;
}

export async function list(
  query: ListRecurringIncomesQuery,
): Promise<PaginatedRecurringIncomes> {
  const where: Prisma.RecurringIncomeWhereInput = { deletedAt: null };
  if (query.frequency) where.frequency = query.frequency;
  if (query.activeOnly) where.isActive = true;
  if (query.clientId) where.clientId = query.clientId;

  const [rows, total] = await Promise.all([
    prisma.recurringIncome.findMany({
      where,
      orderBy: { name: "asc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.recurringIncome.count({ where }),
  ]);
  return {
    items: rows.map(mapIncome),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** Incassi attivi (non cancellati) per il forecast. */
export async function listActive(): Promise<RecurringIncomeData[]> {
  const rows = await prisma.recurringIncome.findMany({
    where: { deletedAt: null, isActive: true },
  });
  return rows.map(mapIncome);
}
