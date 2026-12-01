"use server";

import { redirect } from "next/navigation";
import { completePasswordReset } from "@/modules/password-reset/password-reset.service";

export interface ResetPasswordState {
  error?: string;
  /** Token scaduto, usato o sbagliato: il modulo lascia il posto al messaggio con il link. */
  invalid?: boolean;
}

/**
 * Imposta la nuova password. A successo porta al login, anche se c'e' una sessione aperta:
 * quella sessione e' ormai chiusa (`passwordChangedAt`) e la password nuova non la riapre.
 */
export async function resetPasswordAction(
  _prev: ResetPasswordState,
  formData: FormData,
): Promise<ResetPasswordState> {
  const password = formData.get("password");
  const confirm = formData.get("confirm");
  if (typeof password !== "string" || password !== confirm) {
    return { error: "Le due password non coincidono." };
  }
  const result = await completePasswordReset({ token: formData.get("token"), password });
  if (!result.ok) {
    return result.reason === "weak"
      ? { error: "La password deve avere almeno 8 caratteri." }
      : { invalid: true };
  }
  redirect("/login?reimpostata=1");
}
