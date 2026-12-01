"use server";

import { AuthError } from "next-auth";
import { signIn } from "@/auth";
import { clientIpFromHeaders } from "@/lib/auth/authorize";
import { clearTicketCookie, peekTicketValue, readTicket, setTicketCookie } from "@/lib/auth/mfa-ticket";
import { confirmEnrollment } from "@/modules/totp/totp.service";

export interface EnrollState {
  error?: string;
  /** Presenti solo dopo la conferma: si mostrano una volta e non si rileggono. */
  recoveryCodes?: string[];
}

const ENROLL_ERROR = "Codice non valido o troppi tentativi";

/** Il biglietto del cookie nella modalita' attesa, o null (e il cookie si toglie). */
async function ticketOfMode(mode: "enroll" | "enrolled") {
  const value = await peekTicketValue();
  const ticket = value ? readTicket(value) : null;
  if (!value || !ticket || ticket.mode !== mode) {
    await clearTicketCookie();
    return null;
  }
  return { value, ticket };
}

/** Primo passo: conferma l'attivazione col primo codice e restituisce i codici di recupero. */
export async function confirmEnrollmentAction(_prev: EnrollState, formData: FormData): Promise<EnrollState> {
  const current = await ticketOfMode("enroll");
  if (!current) return { error: ENROLL_ERROR };
  const code = formData.get("code");
  try {
    const { recoveryCodes } = await confirmEnrollment(current.ticket.userId, typeof code === "string" ? code : "", {
      ip: await clientIpFromHeaders(),
    });
    // Da qui in poi vale un biglietto nuovo, solo per aprire la sessione: quello di attivazione no.
    await setTicketCookie({ userId: current.ticket.userId, method: current.ticket.method, mode: "enrolled" });
    return { recoveryCodes };
  } catch {
    // Codice errato, blocco o attivazione non piu' in corso: lo stesso messaggio.
    return { error: ENROLL_ERROR };
  }
}

/** Secondo passo, solo dopo che i codici sono stati mostrati: nasce la sessione. */
export async function finishEnrollmentAction(): Promise<EnrollState> {
  const current = await ticketOfMode("enrolled");
  if (!current) return { error: ENROLL_ERROR };
  try {
    await signIn("totp", { ticket: current.value, redirectTo: "/dashboard" });
  } catch (error) {
    if (error instanceof AuthError) {
      await clearTicketCookie();
      return { error: ENROLL_ERROR };
    }
    throw error;
  }
  return {};
}
