"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePlatformAdmin } from "@/lib/platform/as-platform";
import { resetUserTotp } from "@/modules/platform/platform.service";

/**
 * Azione "Azzera" della sezione Codice a due passaggi. L'amministratore viene sempre da
 * `requirePlatformAdmin()`; il servizio rilegge che l'utente sia membro di QUELL'azienda.
 */

export interface ResetTotpState {
  ok?: boolean;
  message?: string;
  error?: string;
}

const idSchema = z.string().min(1).max(100);

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function messageOf(error: unknown): string {
  if (error instanceof z.ZodError) return error.issues[0]?.message ?? "Valori non validi";
  return error instanceof Error ? error.message : "Operazione non riuscita";
}

export async function resetUserTotpAction(_prev: ResetTotpState, formData: FormData): Promise<ResetTotpState> {
  const admin = await requirePlatformAdmin();
  try {
    const organizationId = idSchema.parse(text(formData, "organizationId"));
    const userId = idSchema.parse(text(formData, "userId"));
    await resetUserTotp(admin, organizationId, userId, text(formData, "reason"));
    revalidatePath(`/piattaforma/aziende/${organizationId}`);
    return { ok: true, message: "Codice a due passaggi azzerato: l'utente riceve un'email e rientra con la sola password" };
  } catch (error) {
    return { error: messageOf(error) };
  }
}
