"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import {
  archiveExpense,
  changeExpenseStatus,
  createCategory,
  createExpense,
  updateCategory,
  updateExpense,
} from "@/modules/expenses/expense.service";

export interface ExpenseState {
  error?: string;
  success?: string;
}

export async function createCategoryAction(
  _prev: ExpenseState,
  formData: FormData,
): Promise<ExpenseState> {
  try {
    const actor = await requireUser();
    await createCategory(actor, {
      name: String(formData.get("name") ?? ""),
      color: String(formData.get("color") ?? ""),
    });
    // Nessuna revalidatePath: il chiamante (useFormAction) fa già router.refresh().
    return { success: "Categoria creata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function updateCategoryAction(
  _prev: ExpenseState,
  formData: FormData,
): Promise<ExpenseState> {
  try {
    const actor = await requireUser();
    await updateCategory(actor, String(formData.get("id") ?? ""), {
      name: String(formData.get("name") ?? ""),
      color: String(formData.get("color") ?? ""),
      isActive: formData.get("isActive") === "on",
    });
    // Nessuna revalidatePath: il chiamante (useFormAction) fa già router.refresh().
    return { success: "Categoria aggiornata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function createExpenseAction(
  _prev: ExpenseState,
  formData: FormData,
): Promise<ExpenseState> {
  try {
    const actor = await requireUser();
    // Registrare una spesa significa che è già pagata: nasce "paid" e genera
    // il movimento in uscita dal conto indicato.
    await createExpense(actor, {
      description: String(formData.get("description") ?? ""),
      categoryId: String(formData.get("categoryId") ?? ""),
      amount: String(formData.get("amount") ?? ""),
      supplierName: String(formData.get("supplierName") ?? ""),
      expenseDate: String(formData.get("expenseDate") ?? ""),
      status: "paid",
      paidFromAccountId: String(formData.get("paidFromAccountId") ?? ""),
      projectId: String(formData.get("projectId") ?? ""),
      clientId: String(formData.get("clientId") ?? ""),
    });
    return { success: "Spesa registrata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function updateExpenseAction(
  _prev: ExpenseState,
  formData: FormData,
): Promise<ExpenseState> {
  try {
    const actor = await requireUser();
    await updateExpense(actor, String(formData.get("id") ?? ""), {
      description: String(formData.get("description") ?? ""),
      categoryId: String(formData.get("categoryId") ?? ""),
      supplierName: String(formData.get("supplierName") ?? ""),
      expenseDate: String(formData.get("expenseDate") ?? ""),
      amount: String(formData.get("amount") ?? ""),
    });
    return { success: "Spesa aggiornata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/** Segna come pagata una spesa in bozza: movimento in uscita dal conto scelto. */
export async function markPaidAction(
  _prev: ExpenseState,
  formData: FormData,
): Promise<ExpenseState> {
  try {
    const actor = await requireUser();
    await changeExpenseStatus(actor, String(formData.get("id") ?? ""), {
      status: "paid",
      paidFromAccountId: String(formData.get("paidFromAccountId") ?? ""),
    });
    // Nessuna revalidatePath: il chiamante (useFormAction) fa già router.refresh().
    return { success: "Spesa segnata come pagata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function archiveExpenseAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await archiveExpense(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: ConfirmDeleteButton fa già router.refresh() al successo.
}
