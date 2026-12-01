"use server";

import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { signIn } from "@/auth";
import { clearTicketCookie, peekTicketValue, readTicket } from "@/lib/auth/mfa-ticket";

export interface CodeState {
  error?: string;
}

/** Stesso messaggio per codice errato, biglietto scaduto o riusato e blocco: non si distingue. */
const CODE_ERROR = "Codice non valido o troppi tentativi";

/**
 * Secondo passo del login (/login/codice). Il biglietto sta nel cookie; `signIn("totp")` lo verifica,
 * lo consuma e controlla il codice. Dopo un errore il biglietto non c'e' piu': si ricomincia dalla
 * password, cosi' il limite non si aggira ritentando sullo stesso biglietto.
 */
export async function verifyCodeAction(_prev: CodeState, formData: FormData): Promise<CodeState> {
  const ticket = await peekTicketValue();
  const parsed = ticket ? readTicket(ticket) : null;
  if (!ticket || !parsed || parsed.mode !== "verify") {
    await clearTicketCookie();
    return { error: CODE_ERROR };
  }
  const code = formData.get("code");
  try {
    await signIn("totp", {
      ticket,
      code: typeof code === "string" ? code : "",
      // /dashboard smista per device (telefono → vista mobile planner).
      redirectTo: "/dashboard",
    });
  } catch (error) {
    if (error instanceof AuthError) {
      await clearTicketCookie();
      return { error: CODE_ERROR };
    }
    // NextAuth lancia un NEXT_REDIRECT in caso di successo: va rilanciato
    throw error;
  }
  return {};
}

export async function restartLoginAction(): Promise<void> {
  await clearTicketCookie();
  redirect("/login");
}
