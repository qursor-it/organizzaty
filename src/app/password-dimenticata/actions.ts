"use server";

import { clientIpFromHeaders } from "@/lib/client-ip";
import { after } from "next/server";
import { requestPasswordReset } from "@/modules/password-reset/password-reset.service";

export interface ForgotPasswordState {
  sent?: boolean;
}

/**
 * Chiede il recupero. La risposta e' identica per qualunque indirizzo; token e invio
 * partono dopo la risposta, legati ad `after()` di Next.
 */
export async function requestPasswordResetAction(
  _prev: ForgotPasswordState,
  formData: FormData,
): Promise<ForgotPasswordState> {
  await requestPasswordReset({ email: formData.get("email"), ip: await clientIpFromHeaders() }, (work) => after(work));
  return { sent: true };
}
