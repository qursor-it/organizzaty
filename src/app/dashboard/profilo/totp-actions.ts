"use server";

import { signOut } from "@/auth";
import { requireUser } from "@/lib/auth";
import { clientIpFromHeaders } from "@/lib/auth/authorize";
import { ConflictError, NotFoundError, PermissionDeniedError, RateLimitedError, ValidationError } from "@/lib/errors";
import { kindOfCode } from "@/modules/totp/totp.schema";
import { beginEnrollment, confirmEnrollment, disableTotp, regenerateRecoveryCodes } from "@/modules/totp/totp.service";

/**
 * Azioni della card "Codice a due passaggi" del Profilo. Chi agisce e' sempre l'utente della
 * sessione: dal client arrivano solo i codici, mai un id. Niente `revalidatePath` su attivazione e
 * rigenerazione: se la pagina si ridisegnasse prima che l'utente abbia salvato i codici, la lista
 * sparirebbe; ci pensa "Ho salvato i codici" con `router.refresh()`.
 */

export interface TotpBeginState {
  error?: string;
  /** Escono una volta, per costruire il QR; il servizio tiene solo la versione cifrata. */
  secret?: string;
  qrSvg?: string;
}
export interface TotpCodesState {
  error?: string;
  /** Presenti solo subito dopo la conferma o la rigenerazione: si mostrano una volta. */
  recoveryCodes?: string[];
}
export interface TotpDisableState {
  error?: string;
}

const CODE_ERROR = "Codice non valido o troppi tentativi";

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

/** L'utente collegato, e nessun altro: mai la sessione di supporto (porta l'id dell'amministratore), mai un token. */
async function ownUser() {
  // La sicurezza dell'account non dipende dall'abbonamento: anche un'azienda bloccata puo' usarla.
  const actor = await requireUser({ allowLocked: true });
  if (actor.via !== "ui" || actor.isServiceAccount) throw new PermissionDeniedError("Operazione non consentita da questa sessione");
  return actor;
}

function errorText(error: unknown): string {
  if (error instanceof PermissionDeniedError || error instanceof ConflictError || error instanceof NotFoundError) return error.message;
  if (error instanceof ValidationError || error instanceof RateLimitedError) return CODE_ERROR;
  console.error("[totp] operazione del profilo non riuscita:", error instanceof Error ? error.name : "errore");
  return "Operazione non riuscita";
}

export async function beginTotpEnrollmentAction(): Promise<TotpBeginState> {
  try {
    const actor = await ownUser();
    const { secret, qrSvg } = await beginEnrollment(actor.id, actor.email);
    return { secret, qrSvg };
  } catch (error) {
    return { error: errorText(error) };
  }
}

export async function confirmTotpEnrollmentAction(_prev: TotpCodesState, formData: FormData): Promise<TotpCodesState> {
  try {
    const actor = await ownUser();
    const { recoveryCodes } = await confirmEnrollment(actor.id, text(formData, "code"), { ip: await clientIpFromHeaders() });
    return { recoveryCodes };
  } catch (error) {
    return { error: errorText(error) };
  }
}

export async function regenerateTotpCodesAction(_prev: TotpCodesState, formData: FormData): Promise<TotpCodesState> {
  try {
    const actor = await ownUser();
    const recoveryCodes = await regenerateRecoveryCodes(actor.id, { code: text(formData, "code") }, { ip: await clientIpFromHeaders() });
    return { recoveryCodes };
  } catch (error) {
    return { error: errorText(error) };
  }
}

export async function disableTotpAction(_prev: TotpDisableState, formData: FormData): Promise<TotpDisableState> {
  try {
    const actor = await ownUser();
    const code = text(formData, "code");
    await disableTotp(actor.id, kindOfCode(code), code, await clientIpFromHeaders());
  } catch (error) {
    return { error: errorText(error) };
  }
  // Tutte le sessioni sono gia' chiuse da passwordChangedAt, anche questa: si toglie il cookie e si torna al login,
  // dove `totpDisattivato=1` fa comparire il messaggio. Fuori dal try: signOut lancia il redirect.
  await signOut({ redirectTo: "/login?totpDisattivato=1" });
  return {};
}
