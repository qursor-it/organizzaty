"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import { changeExpenseStatus } from "@/modules/expenses/expense.service";
import {
  archiveFixedCost,
  createFixedCost,
  updateFixedCost,
} from "@/modules/fixed-costs/fixed-cost.service";

export interface FixedCostState {
  error?: string;
  success?: string;
}

export async function createFixedCostAction(
  _prev: FixedCostState,
  formData: FormData,
): Promise<FixedCostState> {
  try {
    const actor = await requireUser();
    await createFixedCost(actor, {
      name: String(formData.get("name") ?? ""),
      amount: String(formData.get("amount") ?? ""),
      frequency: String(formData.get("frequency") ?? "monthly"),
      categoryId: String(formData.get("categoryId") ?? ""),
      supplierName: String(formData.get("supplierName") ?? ""),
      startDate: String(formData.get("startDate") ?? ""),
      endDate: String(formData.get("endDate") ?? ""),
      autoCreateExpense: formData.has("autoCreateExpense"),
      paidFromAccountId: String(formData.get("paidFromAccountId") ?? ""),
    });
    // Nessuna revalidatePath: il chiamante (useFormAction/ConfirmDeleteButton)
    // fa già router.refresh() al successo.
    return { success: "Costo fisso creato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function updateFixedCostAction(
  _prev: FixedCostState,
  formData: FormData,
): Promise<FixedCostState> {
  try {
    const actor = await requireUser();
    const id = String(formData.get("id") ?? "");
    await updateFixedCost(actor, id, {
      name: String(formData.get("name") ?? ""),
      description: String(formData.get("description") ?? ""),
      amount: String(formData.get("amount") ?? ""),
      frequency: String(formData.get("frequency") ?? "monthly"),
      categoryId: String(formData.get("categoryId") ?? ""),
      supplierName: String(formData.get("supplierName") ?? ""),
      startDate: String(formData.get("startDate") ?? ""),
      endDate: String(formData.get("endDate") ?? ""),
      isActive: formData.has("isActive"),
      autoCreateExpense: formData.has("autoCreateExpense"),
      paidFromAccountId: String(formData.get("paidFromAccountId") ?? ""),
      notes: String(formData.get("notes") ?? ""),
    });
    // Nessuna revalidatePath: il chiamante (useFormAction/ConfirmDeleteButton)
    // fa già router.refresh() al successo.
    return { success: "Spesa ricorrente salvata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function archiveFixedCostAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await archiveFixedCost(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: il chiamante (useFormAction/ConfirmDeleteButton)
  // fa già router.refresh() al successo.
}

/** Segna come pagata la spesa (draft) generata da una spesa ricorrente. */
export async function markFixedCostExpensePaidAction(
  _prev: FixedCostState,
  formData: FormData,
): Promise<FixedCostState> {
  try {
    const actor = await requireUser();
    await changeExpenseStatus(actor, String(formData.get("expenseId") ?? ""), {
      status: "paid",
      paidFromAccountId: String(formData.get("paidFromAccountId") ?? ""),
    });
    // Nessuna revalidatePath: il chiamante (useFormAction/ConfirmDeleteButton)
    // fa già router.refresh() al successo.
    return { success: "Spesa segnata come pagata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}
