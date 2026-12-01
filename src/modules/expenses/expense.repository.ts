import {
  ExpenseStatus,
  type Prisma,
} from "@/generated/prisma/client";
import { prisma, type DbClient } from "@/lib/db";
import type {
  CreateCategoryInput,
  ExpenseCategoryData,
  ExpenseData,
  ListExpensesQuery,
  PaginatedExpenses,
} from "./expense.types";

type ExpenseRow = Prisma.ExpenseGetPayload<true>;

function mapExpense(row: ExpenseRow): ExpenseData {
  return { ...row, amount: row.amount.toNumber() };
}

// --- Categorie ---

export async function createCategory(
  data: CreateCategoryInput,
): Promise<ExpenseCategoryData> {
  return prisma.expenseCategory.create({ data });
}

export async function updateCategory(
  id: string,
  data: Partial<CreateCategoryInput>,
): Promise<ExpenseCategoryData> {
  return prisma.expenseCategory.update({ where: { id }, data });
}

export async function listCategories(): Promise<ExpenseCategoryData[]> {
  return prisma.expenseCategory.findMany({ orderBy: { name: "asc" } });
}

export async function categoryExists(id: string): Promise<boolean> {
  const row = await prisma.expenseCategory.findUnique({
    where: { id },
    select: { id: true },
  });
  return row !== null;
}

/** Nomi fornitore distinti già usati (per l'autocomplete in creazione spesa). */
export async function listSupplierNames(): Promise<string[]> {
  const rows = await prisma.expense.findMany({
    where: { deletedAt: null, supplierName: { not: null } },
    select: { supplierName: true },
    distinct: ["supplierName"],
    orderBy: { supplierName: "asc" },
  });
  return rows
    .map((r) => r.supplierName)
    .filter((s): s is string => Boolean(s));
}

// --- Spese ---

export async function create(data: {
  description: string;
  categoryId?: string | null;
  amount: number;
  status: ExpenseStatus;
  expenseDate?: Date;
  paidFromAccountId?: string | null;
  projectId?: string | null;
  clientId?: string | null;
  supplierName?: string | null;
  incurredByUserId: string | null;
  notes?: string | null;
  createdById: string | null;
  fixedCostId?: string | null;
}): Promise<ExpenseData> {
  return mapExpense(await prisma.expense.create({ data }));
}

export async function update(
  id: string,
  data: Prisma.ExpenseUncheckedUpdateInput,
): Promise<ExpenseData> {
  return mapExpense(await prisma.expense.update({ where: { id }, data }));
}

export async function findById(id: string): Promise<ExpenseData | null> {
  const row = await prisma.expense.findFirst({ where: { id, deletedAt: null } });
  return row ? mapExpense(row) : null;
}

export async function softDelete(
  id: string,
  db: DbClient = prisma,
): Promise<ExpenseData> {
  return mapExpense(
    await db.expense.update({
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
  await db.expense.update({ where: { id }, data: { moneyMovementId } });
}

export async function findGeneratedDates(
  fixedCostId: string,
  expenseDates: Date[],
): Promise<Date[]> {
  if (expenseDates.length === 0) return [];
  const rows = await prisma.expense.findMany({
    where: {
      fixedCostId,
      expenseDate: { in: expenseDates },
    },
    select: { expenseDate: true },
  });
  return rows.map((row) => row.expenseDate);
}

/** Spese draft generate da spese ricorrenti, in attesa di essere pagate. */
export async function listPendingByFixedCostIds(
  fixedCostIds: string[],
): Promise<ExpenseData[]> {
  if (fixedCostIds.length === 0) return [];
  const rows = await prisma.expense.findMany({
    where: {
      fixedCostId: { in: fixedCostIds },
      status: ExpenseStatus.draft,
      deletedAt: null,
    },
    orderBy: { expenseDate: "asc" },
  });
  return rows.map(mapExpense);
}

function buildWhere(query: ListExpensesQuery): Prisma.ExpenseWhereInput {
  const where: Prisma.ExpenseWhereInput = { deletedAt: null };
  if (query.status) where.status = query.status;
  if (query.categoryId) where.categoryId = query.categoryId;
  if (query.projectId) where.projectId = query.projectId;
  return where;
}

export async function list(
  query: ListExpensesQuery,
): Promise<PaginatedExpenses> {
  const where = buildWhere(query);

  const [rows, total] = await Promise.all([
    prisma.expense.findMany({
      where,
      orderBy: { expenseDate: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.expense.count({ where }),
  ]);
  return {
    items: rows.map(mapExpense),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** Somma di amount per le spese che soddisfano gli stessi filtri di `list`. */
export async function sumAmount(query: ListExpensesQuery): Promise<number> {
  const where = buildWhere(query);
  const agg = await prisma.expense.aggregate({
    where,
    _sum: { amount: true },
  });
  return agg._sum.amount?.toNumber() ?? 0;
}

/** Somma di amount per categoria (categoryId null = senza categoria). */
export async function sumAmountByCategory(
  query: ListExpensesQuery,
): Promise<{ categoryId: string | null; amount: number }[]> {
  const where = buildWhere(query);
  const rows = await prisma.expense.groupBy({
    by: ["categoryId"],
    where,
    _sum: { amount: true },
  });
  return rows.map((r) => ({
    categoryId: r.categoryId,
    amount: r._sum.amount?.toNumber() ?? 0,
  }));
}
