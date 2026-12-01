import { ExpenseStatus } from "@/generated/prisma/client";
import { transaction } from "@/lib/db";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { auditActor, recordAudit, writeAuditLog } from "@/modules/audit/audit.service";
import {
  assertCompanyAccount,
  createAutoMovement,
  deleteLinkedMovements,
  removeMovement,
} from "@/modules/money/money.service";
import { assertProjectOfClient } from "@/modules/projects/project.service";
import * as expenseRepo from "./expense.repository";
import { canManageExpenses } from "./expense.permissions";
import { canManageFixedCosts } from "@/modules/fixed-costs/fixed-cost.permissions";
import {
  changeExpenseStatusSchema,
  createCategorySchema,
  createExpenseSchema,
  listExpensesQuerySchema,
  updateCategorySchema,
  updateExpenseSchema,
} from "./expense.schema";
import type {
  ExpenseCategoryData,
  ExpenseData,
  PaginatedExpenses,
} from "./expense.types";

// --- Categorie ---

export async function listCategories(
  actor: AuthUser,
): Promise<ExpenseCategoryData[]> {
  requirePermission(canManageExpenses(actor), "Solo owner/admin");
  return expenseRepo.listCategories();
}

export async function createCategory(
  actor: AuthUser,
  input: unknown,
): Promise<ExpenseCategoryData> {
  requirePermission(canManageExpenses(actor), "Solo owner/admin");
  return expenseRepo.createCategory(createCategorySchema.parse(input));
}

/** Nomi fornitore distinti già usati: suggerimenti per l'autocomplete. */
export async function listSuppliers(actor: AuthUser): Promise<string[]> {
  requirePermission(canManageExpenses(actor), "Solo owner/admin");
  return expenseRepo.listSupplierNames();
}

export async function updateCategory(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<ExpenseCategoryData> {
  requirePermission(canManageExpenses(actor), "Solo owner/admin");
  return expenseRepo.updateCategory(id, updateCategorySchema.parse(input));
}

// --- Spese ---

/** Crea il movimento automatico in uscita quando una spesa è paid. */
async function handlePaid(
  actor: AuthUser,
  expense: ExpenseData,
  paidFromAccountIdOverride?: string | null,
  options: { movementDate?: Date } = {},
): Promise<void> {
  if (expense.moneyMovementId) return; // già generato
  const paidFromAccountId =
    paidFromAccountIdOverride ?? expense.paidFromAccountId ?? null;
  if (!paidFromAccountId) {
    throw new ValidationError(
      "Conto di uscita richiesto per segnare la spesa come pagata",
    );
  }
  // Le spese aziendali si pagano solo da conti aziendali (i personali si
  // pagano dalla finanza personale).
  await assertCompanyAccount(paidFromAccountId);

  // Movimento + aggancio alla spesa in un'unica transazione (come
  // handleReceived in payments): un crash a metà lascerebbe un movimento
  // orfano con saldo già addebitato e moneyMovementId ancora nullo,
  // abilitando un doppio addebito al prossimo tentativo di marcare la spesa
  // come pagata.
  const movement = await transaction(async (tx) => {
    const mv = await createAutoMovement(
      actor,
      {
        fromAccountId: paidFromAccountId,
        toAccountId: null,
        amount: expense.amount,
        expenseId: expense.id,
        projectId: expense.projectId,
        clientId: expense.clientId,
        movementDate: options.movementDate,
        reason: `Spesa: ${expense.description}`,
      },
      tx,
    );
    await expenseRepo.setMovementId(expense.id, mv.id, tx);
    return mv;
  });
  await writeAuditLog({
    userId: actor.id,
    action: "expense.paid",
    entityType: "Expense",
    entityId: expense.id,
    // La spesa è già in memoria: registrarne descrizione e importo costa zero
    // e rende la entry leggibile senza aprirla — prima diceva soltanto l'id
    // del movimento generato.
    before: { description: expense.description, amount: expense.amount, moneyMovementId: null },
    after: {
      description: expense.description,
      amount: expense.amount,
      currency: expense.currency,
      paidFromAccountId,
      moneyMovementId: movement.id,
    },
  });
}

/**
 * Salda una spesa generata da una spesa ricorrente con il suo conto: movimento
 * in uscita datato alla scadenza (non a oggi: la spesa può essere stata
 * generata in ritardo), audit `expense.paid` e stato `paid`. Riusa handlePaid,
 * quindi stesse regole delle spese pagate a mano. Il movimento viene prima
 * dello stato: un crash a metà lascia una bozza già agganciata al movimento,
 * che "Segna pagata" chiude senza doppio addebito.
 *
 * Il permesso è quello delle spese ricorrenti, non delle spese: la chiama la
 * generazione, che crea la spesa senza passare dal modulo spese. Chiedere
 * `expenses` farebbe fallire la generazione (al caricamento della pagina) per
 * chi ha le spese ricorrenti ma non le spese.
 */
export async function markGeneratedExpensePaid(
  actor: AuthUser,
  expense: ExpenseData,
): Promise<ExpenseData> {
  requirePermission(canManageFixedCosts(actor), "Solo owner/admin");
  await handlePaid(actor, expense, undefined, {
    movementDate: expense.expenseDate,
  });
  return expenseRepo.update(expense.id, {
    status: ExpenseStatus.paid,
    updatedById: actor.id,
  });
}

export async function listExpenses(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedExpenses> {
  requirePermission(canManageExpenses(actor), "Solo owner/admin");
  return expenseRepo.list(listExpensesQuerySchema.parse(query ?? {}));
}

/** Spese draft generate da spese ricorrenti, ancora da pagare. */
export async function getPendingExpensesForFixedCosts(
  actor: AuthUser,
  fixedCostIds: string[],
): Promise<ExpenseData[]> {
  requirePermission(canManageExpenses(actor), "Solo owner/admin");
  return expenseRepo.listPendingByFixedCostIds(fixedCostIds);
}

export async function getExpensesTotal(
  actor: AuthUser,
  query: unknown,
): Promise<number> {
  requirePermission(canManageExpenses(actor), "Solo owner/admin");
  return expenseRepo.sumAmount(listExpensesQuerySchema.parse(query ?? {}));
}

/** Ripartizione delle spese per categoria (per il riepilogo sopra la tabella). */
export async function getExpensesByCategory(
  actor: AuthUser,
  query: unknown,
): Promise<{ categoryId: string | null; amount: number }[]> {
  requirePermission(canManageExpenses(actor), "Solo owner/admin");
  return expenseRepo.sumAmountByCategory(listExpensesQuerySchema.parse(query ?? {}));
}

export async function getExpense(
  actor: AuthUser,
  id: string,
): Promise<ExpenseData> {
  requirePermission(canManageExpenses(actor), "Solo owner/admin");
  const expense = await expenseRepo.findById(id);
  if (!expense) throw new NotFoundError("Spesa non trovata");
  return expense;
}

export async function createExpense(
  actor: AuthUser,
  input: unknown,
): Promise<ExpenseData> {
  requirePermission(canManageExpenses(actor), "Solo owner/admin");
  const data = createExpenseSchema.parse(input);
  if (data.categoryId && !(await expenseRepo.categoryExists(data.categoryId))) {
    throw new NotFoundError("Categoria non trovata");
  }
  if (data.status === ExpenseStatus.paid && !data.paidFromAccountId) {
    throw new ValidationError("Conto di uscita richiesto per una spesa pagata");
  }
  await assertProjectOfClient(data.projectId, data.clientId);

  const expense = await expenseRepo.create({
    description: data.description,
    categoryId: data.categoryId,
    amount: data.amount,
    status: data.status,
    expenseDate: data.expenseDate,
    paidFromAccountId: data.paidFromAccountId,
    projectId: data.projectId,
    clientId: data.clientId,
    supplierName: data.supplierName,
    incurredByUserId: actor.id,
    notes: data.notes,
    createdById: actor.id,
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
    },
  });

  if (expense.status === ExpenseStatus.paid) {
    await handlePaid(actor, expense, data.paidFromAccountId);
  }
  return (await expenseRepo.findById(expense.id))!;
}

export async function changeExpenseStatus(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<ExpenseData> {
  requirePermission(canManageExpenses(actor), "Solo owner/admin");
  const existing = await expenseRepo.findById(id);
  if (!existing) throw new NotFoundError("Spesa non trovata");
  const { status, paidFromAccountId } = changeExpenseStatusSchema.parse(input);

  await expenseRepo.update(id, {
    status,
    paidFromAccountId: paidFromAccountId ?? existing.paidFromAccountId,
    updatedById: actor.id,
  });
  await writeAuditLog({
    userId: actor.id,
    action: "expense.updated",
    entityType: "Expense",
    entityId: id,
    // La descrizione sta in entrambi gli snapshot: non cambia, ma è il nome
    // con cui la spesa viene letta nel registro.
    before: { description: existing.description, status: existing.status },
    after: { description: existing.description, status },
  });

  if (status === ExpenseStatus.paid && existing.status !== ExpenseStatus.paid) {
    const updated = await expenseRepo.findById(id);
    if (updated) await handlePaid(actor, updated, paidFromAccountId);
  }
  return (await expenseRepo.findById(id))!;
}

/**
 * Aggiorna una spesa (descrizione, categoria, fornitore, data, importo). Se
 * cambia l'importo di una spesa già pagata, il movimento generato viene
 * sostituito: si cancella quello vecchio e se ne crea uno corretto (i
 * movimenti restano immutabili, vedi regole money in CLAUDE.md). Il conto non
 * è modificabile qui.
 */
export async function updateExpense(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<ExpenseData> {
  requirePermission(canManageExpenses(actor), "Solo owner/admin");
  const existing = await expenseRepo.findById(id);
  if (!existing) throw new NotFoundError("Spesa non trovata");
  const data = updateExpenseSchema.parse(input);

  // categoryId letto dal raw per distinguere "azzera" ("") da "non fornito".
  const rawCategory = (input as { categoryId?: unknown }).categoryId;
  const categoryId =
    typeof rawCategory === "string"
      ? String(rawCategory).trim() || null
      : undefined;
  if (categoryId && !(await expenseRepo.categoryExists(categoryId))) {
    throw new NotFoundError("Categoria non trovata");
  }
  // Solo se il progetto arriva nell'input (come in preventivi e fatture).
  await assertProjectOfClient(data.projectId, data.clientId ?? existing.clientId);

  // Le modifiche effettive, estratte una volta sola: servono al repository e
  // allo snapshot di audit, che così non deve ridurre la stessa logica.
  const modifiche = {
    ...(data.description !== undefined
      ? { description: data.description }
      : {}),
    ...(categoryId !== undefined ? { categoryId } : {}),
    ...(data.supplierName !== undefined
      ? { supplierName: data.supplierName ?? null }
      : {}),
    ...(data.expenseDate !== undefined
      ? { expenseDate: data.expenseDate }
      : {}),
    ...(data.amount !== undefined ? { amount: data.amount } : {}),
  };

  await expenseRepo.update(id, { ...modifiche, updatedById: actor.id });
  const prima = {
    description: existing.description,
    supplierName: existing.supplierName,
    categoryId: existing.categoryId,
    expenseDate: existing.expenseDate,
    amount: existing.amount,
  };
  await writeAuditLog({
    userId: actor.id,
    action: "expense.updated",
    entityType: "Expense",
    entityId: id,
    // Prima erano `{ amount }` e un `after` che diventava `undefined` quando
    // l'importo non cambiava: il dettaglio mostrava l'importo come rimosso e
    // non diceva né quale spesa fosse né cos'altro fosse stato toccato.
    before: prima,
    after: { ...prima, ...modifiche },
  });

  // Importo cambiato su una spesa pagata: sostituisci il movimento generato
  // (cancella + ricrea) in un'unica transazione — un crash a metà
  // lascerebbe l'uscita storica cancellata senza sostituto, corrompendo il
  // saldo derivato (regola money in CLAUDE.md).
  if (
    data.amount !== undefined &&
    data.amount !== existing.amount &&
    existing.moneyMovementId &&
    existing.paidFromAccountId
  ) {
    const amount = data.amount;
    const movementId = existing.moneyMovementId;
    const paidFromAccountId = existing.paidFromAccountId;
    const description = data.description ?? existing.description;
    await transaction(async (tx) => {
      await removeMovement(actor, movementId, tx);
      const movement = await createAutoMovement(
        actor,
        {
          fromAccountId: paidFromAccountId,
          toAccountId: null,
          amount,
          expenseId: id,
          projectId: existing.projectId,
          clientId: existing.clientId,
          reason: `Spesa: ${description}`,
        },
        tx,
      );
      await expenseRepo.setMovementId(id, movement.id, tx);
    });
  }

  return (await expenseRepo.findById(id))!;
}

export async function archiveExpense(
  actor: AuthUser,
  id: string,
): Promise<void> {
  requirePermission(canManageExpenses(actor), "Solo owner/admin");
  const existing = await expenseRepo.findById(id);
  if (!existing) throw new NotFoundError("Spesa non trovata");
  // Spesa, movimenti e audit in un'unica transazione: archiviare la spesa
  // senza togliere l'uscita lascerebbe il saldo derivato con un addebito
  // fantasma. I movimenti si rimuovono senza `canManageMoney` (vedi
  // deleteLinkedMovements): sono una conseguenza della spesa.
  await transaction(async (tx) => {
    await expenseRepo.softDelete(id, tx);
    const removedMovementIds = await deleteLinkedMovements(
      actor,
      { expenseId: id },
      { movementId: existing.moneyMovementId },
      tx,
    );
    await recordAudit(
      {
        ...auditActor(actor),
        action: "expense.deleted",
        entityType: "Expense",
        entityId: id,
        before: {
          description: existing.description,
          supplierName: existing.supplierName,
          amount: existing.amount,
          status: existing.status,
          moneyMovementId: existing.moneyMovementId,
        },
        after: { removedMovementIds },
      },
      tx,
    );
  });
}
