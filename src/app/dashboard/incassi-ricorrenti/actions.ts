"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import {
  archiveRecurringIncome,
  createRecurringIncome,
  updateRecurringIncome,
} from "@/modules/recurring-incomes/recurring-income.service";

export interface RecurringIncomeState {
  error?: string;
  success?: string;
}

export async function createRecurringIncomeAction(
  _prev: RecurringIncomeState,
  formData: FormData,
): Promise<RecurringIncomeState> {
  try {
    const actor = await requireUser();
    await createRecurringIncome(actor, {
      name: String(formData.get("name") ?? ""),
      amount: String(formData.get("amount") ?? ""),
      frequency: String(formData.get("frequency") ?? "monthly"),
      clientId: String(formData.get("clientId") ?? ""),
      startDate: String(formData.get("startDate") ?? ""),
      endDate: String(formData.get("endDate") ?? ""),
    });
    return { success: "Incasso ricorrente creato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function updateRecurringIncomeAction(
  _prev: RecurringIncomeState,
  formData: FormData,
): Promise<RecurringIncomeState> {
  try {
    const actor = await requireUser();
    const id = String(formData.get("id") ?? "");
    await updateRecurringIncome(actor, id, {
      name: String(formData.get("name") ?? ""),
      amount: String(formData.get("amount") ?? ""),
      frequency: String(formData.get("frequency") ?? "monthly"),
      clientId: String(formData.get("clientId") ?? ""),
      startDate: String(formData.get("startDate") ?? ""),
      endDate: String(formData.get("endDate") ?? ""),
      isActive: formData.get("isActive") === "on",
      description: String(formData.get("description") ?? ""),
      notes: String(formData.get("notes") ?? ""),
    });
    // Nessuna revalidatePath: il chiamante (useFormAction) fa già router.refresh().
    return { success: "Incasso ricorrente aggiornato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function archiveRecurringIncomeAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await archiveRecurringIncome(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: ConfirmDeleteButton fa già router.refresh() al successo.
}
