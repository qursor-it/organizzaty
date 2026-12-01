import { NotFoundError } from "@/lib/errors";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { monthlyAmount } from "./recurring-income.calc";
import * as repo from "./recurring-income.repository";
import { canManageRecurringIncomes } from "./recurring-income.permissions";
import {
  createRecurringIncomeSchema,
  listRecurringIncomesQuerySchema,
  updateRecurringIncomeSchema,
} from "./recurring-income.schema";
import type { PaginatedRecurringIncomes, RecurringIncomeData } from "./recurring-income.types";

export async function listRecurringIncomes(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedRecurringIncomes> {
  requirePermission(canManageRecurringIncomes(actor), "Solo owner/admin");
  return repo.list(listRecurringIncomesQuerySchema.parse(query ?? {}));
}

/** Stima mensile di tutti gli incassi attivi (non limitata alla pagina corrente). */
export async function getRecurringIncomesMonthlyTotal(actor: AuthUser): Promise<number> {
  requirePermission(canManageRecurringIncomes(actor), "Solo owner/admin");
  const items = await repo.listActive();
  return items.reduce((s, i) => s + monthlyAmount(i.amount, i.frequency), 0);
}

export async function getRecurringIncome(
  actor: AuthUser,
  id: string,
): Promise<RecurringIncomeData> {
  requirePermission(canManageRecurringIncomes(actor), "Solo owner/admin");
  const income = await repo.findById(id);
  if (!income) throw new NotFoundError("Incasso ricorrente non trovato");
  return income;
}

export async function createRecurringIncome(
  actor: AuthUser,
  input: unknown,
): Promise<RecurringIncomeData> {
  requirePermission(canManageRecurringIncomes(actor), "Solo owner/admin");
  const data = createRecurringIncomeSchema.parse(input);
  const income = await repo.create({ ...data, createdById: actor.id });
  await writeAuditLog({
    userId: actor.id,
    action: "recurring_income.created",
    entityType: "RecurringIncome",
    entityId: income.id,
    after: { name: income.name, amount: income.amount, frequency: income.frequency },
  });
  return income;
}

export async function updateRecurringIncome(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<RecurringIncomeData> {
  requirePermission(canManageRecurringIncomes(actor), "Solo owner/admin");
  const before = await repo.findById(id);
  if (!before) throw new NotFoundError("Incasso ricorrente non trovato");
  const data = updateRecurringIncomeSchema.parse(input);
  const after = await repo.update(id, { ...data, updatedById: actor.id });
  await writeAuditLog({
    userId: actor.id,
    action: "recurring_income.updated",
    entityType: "RecurringIncome",
    entityId: id,
    before,
    after,
  });
  return after;
}

export async function archiveRecurringIncome(
  actor: AuthUser,
  id: string,
): Promise<void> {
  requirePermission(canManageRecurringIncomes(actor), "Solo owner/admin");
  const before = await repo.findById(id);
  if (!before) throw new NotFoundError("Incasso ricorrente non trovato");
  await repo.softDelete(id);
  await writeAuditLog({
    userId: actor.id,
    action: "recurring_income.deleted",
    entityType: "RecurringIncome",
    entityId: id,
    before: { name: before.name },
  });
}
