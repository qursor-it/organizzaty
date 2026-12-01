import { ExpenseStatus } from "@/generated/prisma/client";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { writeAuditLog } from "@/modules/audit/audit.service";
import * as expenseRepo from "@/modules/expenses/expense.repository";
import { markGeneratedExpensePaid } from "@/modules/expenses/expense.service";
import {
  assertCompanyAccount,
  isCompanyAccount,
} from "@/modules/money/money.service";
import { dueOccurrences, monthlyAmount } from "./fixed-cost.calc";
import * as fixedCostRepo from "./fixed-cost.repository";
import { canManageFixedCosts } from "./fixed-cost.permissions";
import {
  createFixedCostSchema,
  listFixedCostsQuerySchema,
  updateFixedCostSchema,
} from "./fixed-cost.schema";
import type { FixedCostData, PaginatedFixedCosts } from "./fixed-cost.types";

function expenseDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

export async function listFixedCosts(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedFixedCosts> {
  requirePermission(canManageFixedCosts(actor), "Solo owner/admin");
  return fixedCostRepo.list(listFixedCostsQuerySchema.parse(query ?? {}));
}

/** Stima mensile di tutti i costi attivi (non limitata alla pagina corrente). */
export async function getFixedCostsMonthlyTotal(actor: AuthUser): Promise<number> {
  requirePermission(canManageFixedCosts(actor), "Solo owner/admin");
  const items = await fixedCostRepo.listActive();
  return items.reduce((s, c) => s + monthlyAmount(c.amount, c.frequency), 0);
}

/**
 * Ripartizione per categoria della stima mensile dei costi attivi (frequenze
 * diverse non sono sommabili come importo grezzo: si usa l'equivalente mensile,
 * coerente con getFixedCostsMonthlyTotal).
 */
export async function getFixedCostsByCategoryMonthly(
  actor: AuthUser,
): Promise<{ categoryId: string | null; amount: number }[]> {
  requirePermission(canManageFixedCosts(actor), "Solo owner/admin");
  const items = await fixedCostRepo.listActive();
  const byCategory = new Map<string | null, number>();
  for (const cost of items) {
    const key = cost.categoryId;
    byCategory.set(
      key,
      (byCategory.get(key) ?? 0) + monthlyAmount(cost.amount, cost.frequency),
    );
  }
  return [...byCategory.entries()].map(([categoryId, amount]) => ({
    categoryId,
    amount,
  }));
}

export async function getFixedCost(
  actor: AuthUser,
  id: string,
): Promise<FixedCostData> {
  requirePermission(canManageFixedCosts(actor), "Solo owner/admin");
  const cost = await fixedCostRepo.findById(id);
  if (!cost) throw new NotFoundError("Costo fisso non trovato");
  return cost;
}

export async function materializeDueFixedCostExpenses(
  actor: AuthUser,
  reference: Date = new Date(),
): Promise<number> {
  requirePermission(canManageFixedCosts(actor), "Solo owner/admin");
  const costs = await fixedCostRepo.listAutoCreateCandidates();
  let generated = 0;

  for (const cost of costs) {
    const dueDates = dueOccurrences(cost, reference);
    if (dueDates.length === 0) continue;

    // Un conto non più aziendale o archiviato non deve far fallire la
    // generazione (gira al caricamento delle pagine): in quel caso le spese
    // restano bozze da pagare a mano.
    const paidFromAccountId =
      cost.paidFromAccountId && (await isCompanyAccount(cost.paidFromAccountId))
        ? cost.paidFromAccountId
        : null;

    const existingDates = await expenseRepo.findGeneratedDates(cost.id, dueDates);
    const existingKeys = new Set(existingDates.map(expenseDateKey));

    for (const expenseDate of dueDates) {
      if (existingKeys.has(expenseDateKey(expenseDate))) continue;

      const expense = await expenseRepo
        .create({
          description: cost.description ?? cost.name,
          categoryId: cost.categoryId,
          amount: cost.amount,
          status: ExpenseStatus.draft,
          expenseDate,
          paidFromAccountId,
          projectId: cost.projectId,
          clientId: cost.clientId,
          supplierName: cost.supplierName,
          incurredByUserId: actor.id,
          notes: cost.notes
            ? `Generata da spesa ricorrente: ${cost.name}\n\n${cost.notes}`
            : `Generata da spesa ricorrente: ${cost.name}`,
          createdById: actor.id,
          fixedCostId: cost.id,
        })
        .catch((error: unknown) => {
          if (isUniqueConstraintError(error)) return null;
          throw error;
        });

      if (!expense) continue;

      generated += 1;
      await writeAuditLog({
        userId: actor.id,
        action: "fixed_cost.expense_generated",
        entityType: "FixedCost",
        entityId: cost.id,
        after: {
          name: cost.name,
          expenseId: expense.id,
          amount: expense.amount,
          expenseDate,
        },
      });
      await writeAuditLog({
        userId: actor.id,
        action: "expense.created",
        entityType: "Expense",
        entityId: expense.id,
        after: {
          description: expense.description,
          supplierName: expense.supplierName,
          amount: expense.amount,
          status: expense.status,
          fixedCostId: cost.id,
        },
      });
      // Con il conto la scadenza è già dovuta: la spesa nasce pagata, con il
      // movimento in uscita datato alla scadenza.
      if (paidFromAccountId) await markGeneratedExpensePaid(actor, expense);
    }

    await fixedCostRepo.setLastGeneratedExpenseDate(
      cost.id,
      dueDates[dueDates.length - 1],
    );
  }

  return generated;
}

export async function createFixedCost(
  actor: AuthUser,
  input: unknown,
): Promise<FixedCostData> {
  requirePermission(canManageFixedCosts(actor), "Solo owner/admin");
  const data = createFixedCostSchema.parse(input);
  if (data.paidFromAccountId) await assertCompanyAccount(data.paidFromAccountId);
  const cost = await fixedCostRepo.create({ ...data, createdById: actor.id });
  await writeAuditLog({
    userId: actor.id,
    action: "fixed_cost.created",
    entityType: "FixedCost",
    entityId: cost.id,
    after: {
      name: cost.name,
      amount: cost.amount,
      frequency: cost.frequency,
      autoCreateExpense: cost.autoCreateExpense,
    },
  });
  return cost;
}

export async function updateFixedCost(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<FixedCostData> {
  requirePermission(canManageFixedCosts(actor), "Solo owner/admin");
  const before = await fixedCostRepo.findById(id);
  if (!before) throw new NotFoundError("Costo fisso non trovato");
  const data = updateFixedCostSchema.parse(input);
  const effectiveAutoCreateExpense =
    data.autoCreateExpense ?? before.autoCreateExpense;
  const effectiveStartDate =
    data.startDate === undefined ? before.startDate : data.startDate;
  if (effectiveAutoCreateExpense && !effectiveStartDate) {
    throw new ValidationError(
      "Data di inizio richiesta per generare spese automatiche",
    );
  }
  const effectivePaidFromAccountId =
    data.paidFromAccountId === undefined
      ? before.paidFromAccountId
      : data.paidFromAccountId;
  if (effectiveAutoCreateExpense && !effectivePaidFromAccountId) {
    throw new ValidationError(
      "Conto di pagamento richiesto per generare spese automatiche",
    );
  }
  if (data.paidFromAccountId) await assertCompanyAccount(data.paidFromAccountId);
  const after = await fixedCostRepo.update(id, { ...data, updatedById: actor.id });
  await writeAuditLog({
    userId: actor.id,
    action: "fixed_cost.updated",
    entityType: "FixedCost",
    entityId: id,
    before,
    after,
  });
  return after;
}

export async function archiveFixedCost(
  actor: AuthUser,
  id: string,
): Promise<void> {
  requirePermission(canManageFixedCosts(actor), "Solo owner/admin");
  const before = await fixedCostRepo.findById(id);
  if (!before) throw new NotFoundError("Costo fisso non trovato");
  await fixedCostRepo.softDelete(id);
  await writeAuditLog({
    userId: actor.id,
    action: "fixed_cost.deleted",
    entityType: "FixedCost",
    entityId: id,
    before: { name: before.name },
  });
}
