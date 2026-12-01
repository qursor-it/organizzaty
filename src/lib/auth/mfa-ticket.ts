import crypto from "node:crypto";
import { cookies } from "next/headers";

/**
 * Biglietto del secondo passo del login: nasce quando la password ha riconosciuto un
 * utente che deve ancora dare il codice, e vale per il solo passo successivo. Non e' una sessione:
 * non porta azienda, ruoli o altro, solo chi e', da dove e' passato (`password`) e cosa
 * deve fare (`verify` il codice, oppure `enroll` l'attivazione del TOTP). Dopo il codice la sessione
 * si ricostruisce dal database. Un biglietto `enroll` non apre mai una sessione: solo
 * `confirmEnrollment` riuscito lo sostituisce, nel browser di chi ha dato il codice, con un
 * biglietto `enrolled` di vita breve, che e' l'unico a valere per aprirla.
 *
 * Formato come `signSession` (`base64url(payload).base64url(hmac)`), ma con un prefisso nella firma:
 * una sessione o un ticket del collab, firmati con lo stesso segreto, non valgono come biglietto.
 * Il `jti` serve a usarlo una volta sola (lo consuma `authorizeTotp`, su `rateLimit`).
 */

export type TicketMethod = "password";
export type TicketMode = "verify" | "enroll" | "enrolled";

export interface MfaTicket {
  userId: string;
  method: TicketMethod;
  mode: TicketMode;
  /** Scadenza in epoch millisecondi. */
  exp: number;
  /** Identificativo casuale, per usarlo una volta sola. */
  jti: string;
}

export const MFA_TICKET_COOKIE = "hub_mfa_ticket";
/** Il codice si da' subito dopo la password. */
export const VERIFY_TICKET_TTL_MS = 5 * 60 * 1000;
/** L'attivazione richiede di inquadrare il QR e di copiare i codici di recupero: piu' tempo. */
export const ENROLL_TICKET_TTL_MS = 15 * 60 * 1000;
/** Dopo la conferma resta solo il tempo di copiare i codici di recupero e continuare. */
export const ENROLLED_TICKET_TTL_MS = 5 * 60 * 1000;

const SIGNATURE_PREFIX = "mfa-ticket:";

function hmac(data: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(SIGNATURE_PREFIX + data).digest("base64url");
}

export function signTicket(ticket: MfaTicket, secret: string): string {
  const data = Buffer.from(JSON.stringify(ticket)).toString("base64url");
  return `${data}.${hmac(data, secret)}`;
}

/** Il biglietto se firma, forma e scadenza tornano, altrimenti null (mai un'eccezione). */
export function verifyTicket(token: string, secret: string, now: number = Date.now()): MfaTicket | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [data, sig] = parts as [string, string];
  const a = Buffer.from(sig);
  const b = Buffer.from(hmac(data, secret));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const t = JSON.parse(Buffer.from(data, "base64url").toString()) as Partial<MfaTicket>;
    if (typeof t.userId !== "string" || t.userId === "") return null;
    if (t.method !== "password") return null;
    if (t.mode !== "verify" && t.mode !== "enroll" && t.mode !== "enrolled") return null;
    if (typeof t.jti !== "string" || t.jti === "") return null;
    if (typeof t.exp !== "number" || t.exp < now) return null;
    return { userId: t.userId, method: t.method, mode: t.mode, exp: t.exp, jti: t.jti };
  } catch {
    return null;
  }
}

function authSecret(): string {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET (o NEXTAUTH_SECRET) non configurato");
  return secret;
}

/** Il biglietto firmato con il segreto dell'app, pronto per il cookie. */
export function issueTicket(
  input: { userId: string; method: TicketMethod; mode: TicketMode },
  now: number = Date.now(),
): { token: string; maxAgeSeconds: number } {
  const ttl =
    input.mode === "enroll"
      ? ENROLL_TICKET_TTL_MS
      : input.mode === "enrolled"
        ? ENROLLED_TICKET_TTL_MS
        : VERIFY_TICKET_TTL_MS;
  const token = signTicket({ ...input, exp: now + ttl, jti: crypto.randomUUID() }, authSecret());
  return { token, maxAgeSeconds: Math.floor(ttl / 1000) };
}

/** Verifica un biglietto col segreto dell'app. */
export function readTicket(token: string): MfaTicket | null {
  return verifyTicket(token, authSecret());
}

export async function setTicketCookie(input: {
  userId: string;
  method: TicketMethod;
  mode: TicketMode;
}): Promise<void> {
  const { token, maxAgeSeconds } = issueTicket(input);
  (await cookies()).set(MFA_TICKET_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: maxAgeSeconds,
  });
}

/** Legge il biglietto senza toglierlo (le pagine lo guardano, l'azione lo consuma). */
export async function peekTicketCookie(): Promise<MfaTicket | null> {
  const value = (await cookies()).get(MFA_TICKET_COOKIE)?.value;
  return value ? readTicket(value) : null;
}

/** Valore grezzo del cookie, senza toglierlo: l'azione lo passa a `signIn("totp")`, che lo consuma. */
export async function peekTicketValue(): Promise<string | null> {
  return (await cookies()).get(MFA_TICKET_COOKIE)?.value || null;
}

/** Cancella il cookie del biglietto: da chiamare a ogni esito. */
export async function clearTicketCookie(): Promise<void> {
  try {
    (await cookies()).delete(MFA_TICKET_COOKIE);
  } catch {
    // In un contesto in sola lettura scade da solo in pochi minuti.
  }
}

/** Legge il valore grezzo del cookie e lo cancella nello stesso passo. */
export async function takeTicketCookie(): Promise<string | null> {
  const value = (await cookies()).get(MFA_TICKET_COOKIE)?.value ?? null;
  await clearTicketCookie();
  return value || null;
}
