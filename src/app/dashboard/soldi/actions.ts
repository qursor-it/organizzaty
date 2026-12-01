"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import {
  createAccount,
  createMovement,
  deleteMovement,
  updateAccount,
} from "@/modules/money/money.service";

export interface MoneyState {
  error?: string;
  success?: string;
}

export async function createAccountAction(
  _prev: MoneyState,
  formData: FormData,
): Promise<MoneyState> {
  try {
    const actor = await requireUser();
    await createAccount(actor, {
      name: String(formData.get("name") ?? ""),
      type: String(formData.get("type") ?? "other"),
      initialBalance: String(formData.get("initialBalance") ?? "0"),
      notes: String(formData.get("notes") ?? ""),
    });
    return { success: "Conto creato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function updateAccountAction(
  _prev: MoneyState,
  formData: FormData,
): Promise<MoneyState> {
  try {
    const actor = await requireUser();
    await updateAccount(actor, String(formData.get("id") ?? ""), {
      name: String(formData.get("name") ?? ""),
      type: String(formData.get("type") ?? "other"),
      initialBalance: String(formData.get("initialBalance") ?? "0"),
      notes: String(formData.get("notes") ?? ""),
      isActive: formData.get("isActive") === "on",
    });
    return { success: "Conto aggiornato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

function resolveAccountId(formData: FormData, key: string): string {
  const v = String(formData.get(key) ?? "");
  return v === "_ext" ? "" : v;
}

export async function createMovementAction(
  _prev: MoneyState,
  formData: FormData,
): Promise<MoneyState> {
  try {
    const actor = await requireUser();
    await createMovement(actor, {
      fromAccountId: resolveAccountId(formData, "fromAccountId"),
      toAccountId: resolveAccountId(formData, "toAccountId"),
      amount: String(formData.get("amount") ?? ""),
      movementDate: String(formData.get("movementDate") ?? ""),
      reason: String(formData.get("reason") ?? ""),
    });
    return { success: "Movimento registrato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function deleteMovementAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await deleteMovement(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: ConfirmDeleteButton fa già router.refresh() al successo.
}
