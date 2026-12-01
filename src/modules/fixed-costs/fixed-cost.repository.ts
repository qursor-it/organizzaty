import { type Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import type {
  CreateFixedCostInput,
  FixedCostData,
  ListFixedCostsQuery,
  PaginatedFixedCosts,
} from "./fixed-cost.types";

type Row = Prisma.FixedCostGetPayload<true>;

function mapCost(row: Row): FixedCostData {
  return { ...row, amount: row.amount.toNumber() };
}

export async function create(
  data: CreateFixedCostInput & { createdById: string | null },
): Promise<FixedCostData> {
  return mapCost(await prisma.fixedCost.create({ data }));
}

export async function update(
  id: string,
  data: Prisma.FixedCostUpdateInput,
): Promise<FixedCostData> {
  return mapCost(await prisma.fixedCost.update({ where: { id }, data }));
}

export async function softDelete(id: string): Promise<FixedCostData> {
  return mapCost(
    await prisma.fixedCost.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    }),
  );
}

export async function findById(id: string): Promise<FixedCostData | null> {
  const row = await prisma.fixedCost.findFirst({ where: { id, deletedAt: null } });
  return row ? mapCost(row) : null;
}

export async function list(
  query: ListFixedCostsQuery,
): Promise<PaginatedFixedCosts> {
  const where: Prisma.FixedCostWhereInput = { deletedAt: null };
  if (query.categoryId) where.categoryId = query.categoryId;
  if (query.frequency) where.frequency = query.frequency;
  if (query.activeOnly) where.isActive = true;

  const [rows, total] = await Promise.all([
    prisma.fixedCost.findMany({
      where,
      orderBy: { name: "asc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.fixedCost.count({ where }),
  ]);
  return {
    items: rows.map(mapCost),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** Costi attivi (non cancellati) per il forecast (Step 26). */
export async function listActive(): Promise<FixedCostData[]> {
  const rows = await prisma.fixedCost.findMany({
    where: { deletedAt: null, isActive: true },
  });
  return rows.map(mapCost);
}

export async function listAutoCreateCandidates(): Promise<FixedCostData[]> {
  const rows = await prisma.fixedCost.findMany({
    where: {
      deletedAt: null,
      isActive: true,
      autoCreateExpense: true,
      startDate: { not: null },
    },
    orderBy: { name: "asc" },
  });
  return rows.map(mapCost);
}

export async function setLastGeneratedExpenseDate(
  id: string,
  lastGeneratedExpenseDate: Date,
): Promise<void> {
  await prisma.fixedCost.update({
    where: { id },
    data: { lastGeneratedExpenseDate },
  });
}
