import { timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";

/**
 * Autenticazione del canale app → sidecar PDF.
 *
 * Segreto DEDICATO (`PDF_INTERNAL_SECRET`), non più `AUTH_SECRET`: il container
 * di stampa fa girare Chromium con `--no-sandbox` su HTML che arriva dagli
 * utenti, quindi è l'ultimo posto in cui deve vivere la chiave di firma delle
 * sessioni NextAuth — con quella, chi esce dal renderer forgia una sessione
 * valida di qualunque utente. Con un segreto suo il peggio che ottiene è
 * chiedere altri render, e la rotazione non butta giù le sessioni di nessuno.
 *
 * Nessun fallback su `AUTH_SECRET`/`NEXTAUTH_SECRET`: un fallback silenzioso
 * rimetterebbe in piedi esattamente ciò che questo modulo esiste per togliere.
 *
 * File separato da index.ts (come services/collab/auth.ts) perché index.ts
 * apre il server all'import: la regola di sicurezza va testabile da sola.
 */

/** Header con cui l'app si presenta al sidecar. */
export const PDF_SECRET_HEADER = "x-pdf-secret";

/** Variabile d'ambiente del segreto dedicato, l'unica letta. */
export const PDF_SECRET_ENV = "PDF_INTERNAL_SECRET";

/** Il sidecar non ha un segreto configurato: non può servire `/render`. */
export class MissingPdfSecretError extends Error {
  constructor() {
    super(
      `${PDF_SECRET_ENV} non impostato: è il segreto dedicato del canale app → sidecar (vedi .env.example). Generarlo con "openssl rand -base64 48" e passarlo identico all'app e al sidecar.`,
    );
    this.name = "MissingPdfSecretError";
  }
}

/**
 * Segreto atteso, o `MissingPdfSecretError`. Chiamato all'avvio: un sidecar
 * senza segreto non deve restare in ascolto rispondendo 401 a tutti, deve
 * morire con un messaggio che dice cosa manca.
 */
export function requirePdfSecret(
  env: Record<string, string | undefined> = process.env,
): string {
  const secret = env[PDF_SECRET_ENV]?.trim();
  if (!secret) throw new MissingPdfSecretError();
  return secret;
}

/**
 * Confronto in tempo costante dell'header condiviso contro il segreto atteso.
 * Il controllo di lunghezza è obbligatorio: `timingSafeEqual` lancia su buffer
 * di dimensioni diverse.
 */
export function isAuthorized(
  headers: IncomingHttpHeaders,
  secret: string,
): boolean {
  const header = headers[PDF_SECRET_HEADER];
  const provided = Array.isArray(header) ? header[0] : header;
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
