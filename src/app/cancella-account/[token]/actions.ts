"use server";

import { clientIpFromHeaders } from "@/lib/client-ip";
import { confirmAccountErasure } from "@/modules/account-erasure/account-erasure.service";

export interface ConfirmErasureState {
  error?: string;
  /** Token scaduto, usato o sbagliato: il modulo lascia il posto al messaggio con il link. */
  invalid?: boolean;
  expired?: boolean;
  done?: boolean;
}

/** Conferma la cancellazione (POST: il GET non consuma). Una password sbagliata non consuma il link. */
export async function confirmAccountErasureAction(
  _prev: ConfirmErasureState,
  formData: FormData,
): Promise<ConfirmErasureState> {
  const password = formData.get("password");
  const result = await confirmAccountErasure({
    token: formData.get("token"),
    password: typeof password === "string" && password !== "" ? password : undefined,
    code: formData.get("code"),
    ip: await clientIpFromHeaders(),
  });
  if (result.ok) return { done: true };
  if (result.reason === "wrong_password") return { error: "La password non è corretta." };
  if (result.reason === "wrong_code") return { error: "Il codice a due passaggi non è valido." };
  return result.reason === "expired" ? { invalid: true, expired: true } : { invalid: true };
}
