/**
 * Costanti della sessione di supporto, senza dipendenze: le legge anche il middleware (Edge).
 */

/**
 * Nome del cookie firmato che tiene aperta la sessione di supporto. In produzione ha il prefisso
 * `__Host-` (Secure, Path=/, senza Domain): un sottodominio non puo' piantarne uno suo. In sviluppo
 * e nei test, su http://localhost, il nome senza prefisso.
 */
export function supportCookieName(production: boolean = process.env.NODE_ENV === "production"): string {
  return production ? "__Host-hub_support" : "hub_support";
}
export const SUPPORT_COOKIE = supportCookieName();

/**
 * Gli attributi del cookie, gli stessi per crearlo e per cancellarlo: un cookie `__Host-` senza
 * `Secure` il browser lo ignora, anche quando e' una cancellazione. Niente `domain`.
 */
export function supportCookieAttributes(production: boolean = process.env.NODE_ENV === "production") {
  return { httpOnly: true, sameSite: "strict" as const, secure: production, path: "/" };
}

/** Il cookie di ingresso: valore firmato e durata in secondi. */
export function supportCookieSet(value: string, maxAge: number, production?: boolean) {
  return { name: supportCookieName(production), value, maxAge, ...supportCookieAttributes(production) };
}

/** La cancellazione: valore vuoto, durata 0 e gli stessi attributi dell'ingresso. */
export function supportCookieDeletion(production?: boolean) {
  return { name: supportCookieName(production), value: "", maxAge: 0, ...supportCookieAttributes(production) };
}

/** Margine oltre `exp` per cui il browser continua a mandare il cookie: la richiesta dopo la scadenza scrive la fine. */
export const SUPPORT_COOKIE_GRACE_SECONDS = 3600;

/** L'unica richiesta non-GET che il middleware lascia passare con il cookie: l'uscita. */
export const SUPPORT_EXIT_PATH = "/api/support/exit";

/** Durata massima di una sessione di supporto, anche con un consenso piu' lungo. */
export const SUPPORT_SESSION_MAX_HOURS = 8;
export const SUPPORT_SESSION_MAX_MS = SUPPORT_SESSION_MAX_HOURS * 3_600_000;

/** Quanto resta in cache l'esito dei controlli sul database (revoca e perdita del flag valgono entro questo tempo). */
export const SUPPORT_CHECK_CACHE_MS = 5_000;

/** Il rifiuto di ogni scrittura in sessione di supporto: lo dicono il middleware, le API e l'interfaccia. */
export const SUPPORT_READ_ONLY_MESSAGE = "Sei in modalità supporto: sola lettura";
