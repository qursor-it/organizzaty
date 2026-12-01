"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";
import { AuthError } from "next-auth";
import { signIn } from "@/auth";
import { getCurrentUser } from "@/lib/auth";
import { clientIpFromHeaders } from "@/lib/client-ip";
import { confirmRegistration, resendRegistration } from "@/modules/registration/registration.service";

export interface ConfirmRegistrationState {
  /** Errore del modulo (password diversa o debole): il modulo resta e si corregge. */
  error?: string;
  /** La conferma non si puo' completare: il modulo lascia il posto al messaggio. */
  failure?: "invalid" | "expired" | "closed" | "cap" | "email_taken" | "logged_in" | "error";
}

export interface ResendRegistrationState {
  resent?: boolean;
}

/**
 * Conferma l'email e crea l'account. Il token arriva dal campo nascosto del modulo (come nelle pagine di
 * reimposta-password e invito) e non finisce mai in un log. A successo entra con il login normale: nessun provider
 * nuovo, nessun secondo fattore (l'utente e' nuovo). Il redirect che `signIn` lancia a successo non va inghiottito.
 */
export async function confirmRegistrationAction(
  _prev: ConfirmRegistrationState,
  formData: FormData,
): Promise<ConfirmRegistrationState> {
  // Come la pagina in GET: con una sessione aperta il link non si consuma (un POST puo' arrivare da un modulo
  // rimasto aperto in un'altra scheda).
  if (await getCurrentUser()) return { failure: "logged_in" };
  const password = formData.get("password");
  const confirm = formData.get("confirm");
  if (typeof password !== "string" || password !== confirm) {
    return { error: "Le due password non coincidono." };
  }
  let result: Awaited<ReturnType<typeof confirmRegistration>>;
  try {
    result = await confirmRegistration({ token: formData.get("token"), password, ip: await clientIpFromHeaders() });
  } catch (error) {
    console.error("[registrati] conferma non completata:", error instanceof Error ? error.name : "errore");
    return { failure: "error" };
  }
  if (!result.ok) {
    // Weak e too_many lasciano il modulo dov'e': si corregge o si riprova tra poco, con lo stesso link.
    if (result.reason === "weak") return { error: "La password deve avere almeno 8 caratteri." };
    if (result.reason === "too_many") return { error: "Troppi tentativi, riprova tra qualche minuto." };
    return { failure: result.reason };
  }
  try {
    await signIn("credentials", { email: result.email, password, redirectTo: "/dashboard" });
  } catch (error) {
    // NextAuth lancia un NEXT_REDIRECT a successo: va rilanciato. Solo un AuthError e' un ingresso fallito.
    if (!(error instanceof AuthError)) throw error;
  }
  // Arriva qui solo se l'ingresso e' fallito: l'account esiste, si accede dal login.
  redirect("/login?registrato=1");
}

/** "Ricevi un nuovo link" su un link scaduto. La risposta non dice nulla del token ne' dei limiti. */
export async function resendRegistrationAction(
  _prev: ResendRegistrationState,
  formData: FormData,
): Promise<ResendRegistrationState> {
  try {
    await resendRegistration(formData.get("token"), (work) => after(work));
  } catch (error) {
    // Stessa risposta neutra anche se qualcosa va storto; nel log solo il nome dell'errore, mai il token.
    console.error("[registrati] nuovo link non richiesto:", error instanceof Error ? error.name : "errore");
  }
  return { resent: true };
}
