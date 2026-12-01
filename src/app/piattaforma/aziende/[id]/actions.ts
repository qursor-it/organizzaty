"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { requirePlatformAdmin } from "@/lib/platform/as-platform";
import { supportCookieSet } from "@/modules/support/support.constants";
import { startSupportSession } from "@/modules/support/support.session.service";

/**
 * Ingresso in sola lettura dalla scheda dell'azienda. L'amministratore viene sempre da
 * `requirePlatformAdmin()`; il consenso e il motivo si ricontrollano nel servizio.
 */

export interface SupportEntryState {
  error?: string;
}

const idSchema = z.string().min(1).max(100);

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

export async function enterSupportAction(_prev: SupportEntryState, formData: FormData): Promise<SupportEntryState> {
  const admin = await requirePlatformAdmin();
  try {
    const organizationId = idSchema.parse(text(formData, "organizationId"));
    const started = await startSupportSession(admin, { organizationId, reason: text(formData, "reason") });
    const cookie = supportCookieSet(started.cookie, started.maxAgeSeconds);
    (await cookies()).set(cookie);
  } catch (error) {
    if (error instanceof z.ZodError) return { error: error.issues[0]?.message ?? "Valori non validi" };
    // Solo gli errori applicativi hanno un testo pensato per chi legge; il resto non esce dal server.
    if (error instanceof AppError) return { error: error.message };
    console.error("[support] ingresso non riuscito:", error instanceof Error ? error.name : "errore");
    return { error: "Operazione non riuscita" };
  }
  // Fuori dal try: redirect() lancia.
  redirect("/dashboard");
}
