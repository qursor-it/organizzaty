"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import { updateSettings } from "@/modules/settings/settings.service";

export interface RevenueGoalState {
  error?: string;
  success?: string;
}

export async function updateRevenueGoalAction(
  _prev: RevenueGoalState,
  formData: FormData,
): Promise<RevenueGoalState> {
  try {
    const actor = await requireUser();
    await updateSettings(actor, {
      revenueGoalAmount: String(formData.get("amount") ?? ""),
      revenueGoalDeadline: String(formData.get("deadline") ?? ""),
    });
    // Nessuna revalidatePath: il chiamante (useFormAction) fa già router.refresh().
    return { success: "Obiettivo aggiornato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}
