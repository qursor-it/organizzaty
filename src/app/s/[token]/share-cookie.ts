import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import {
  SHARE_ACCESS_TTL_MS,
  verifyShareAccess,
  type ShareAccessPayload,
} from "@/lib/auth/share-access";

/**
 * Il cookie di sblocco della pagina pubblica `/s/<token>`: nome, ambito,
 * segreto, scadenza e — soprattutto — l'UNICO modo in cui questa superficie
 * legge la prova di sblocco.
 *
 * Vive in un file a parte perché i chiamanti sono già tre (la pagina, l'action
 * di sblocco, la route di download) e il task dell'upload esterno ne aggiunge
 * altri: un solo posto in cui il cookie viene letto significa un solo posto in
 * cui la firma viene verificata.
 *
 * REGOLA DI SICUREZZA. `ShareAccess` — la prova che il service ri-valida a
 * ogni chiamata — si costruisce ESCLUSIVAMENTE dal payload che ritorna
 * `verifyShareAccess`. È l'unico dato di questa pagina coperto da HMAC: token
 * nell'URL, campi del form e query string sono tutti scrivibili da chi apre il
 * link, e un `shareId` preso da lì varrebbe come uno sblocco che nessuno ha
 * mai fatto. Le funzioni qui sotto ritornano quindi il payload verificato o
 * `null`, e non esiste una variante che accetti pezzi da altre fonti.
 */

export const SHARE_ACCESS_COOKIE = "hub_share_access";

/**
 * Ambito del cookie: ESATTAMENTE il link che l'ha emesso. Sbloccare una
 * condivisione non deve spedire il cookie alle altre né al resto dell'app
 * (dove viaggia la sessione utente).
 *
 * `/s/<token>` copre anche `/s/<token>/download/<id>` — il prefisso è seguito
 * da `/` — mentre un token che ne ha un altro come prefisso NON matcha: il
 * carattere successivo dovrebbe essere `/` (RFC 6265 §5.1.4).
 */
export function shareCookiePath(token: string): string {
  return `/s/${encodeURIComponent(token)}`;
}

/** Il cookie va in chiaro solo dove non c'è TLS: in produzione mai. */
export function shareCookieSecure(): boolean {
  return process.env.NODE_ENV === "production";
}

/**
 * Lo stesso segreto del resto dell'app (sessione utente, ticket collab): i
 * token di sblocco non sono confondibili con gli altri grazie al prefisso di
 * versione `s1` e al campo `shareId`, non grazie a un secret diverso.
 */
export function shareAccessSecret(): string {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!secret) {
    throw new Error("AUTH_SECRET (o NEXTAUTH_SECRET) non configurato");
  }
  return secret;
}

/**
 * Scadenza dello sblocco: il minimo fra la durata del cookie e la scadenza
 * della condivisione. Senza il clamp, uno sblocco fatto poco prima della
 * scadenza sopravviverebbe al link stesso — il service lo fermerebbe comunque
 * (409), ma la pagina continuerebbe a mostrare una lista che ogni download
 * rifiuta. `unlockShare` restituisce `expiresAt` proprio per questo.
 */
export function clampShareAccessExp(now: number, expiresAt: Date | null): number {
  const ttlExp = now + SHARE_ACCESS_TTL_MS;
  if (!expiresAt) return ttlExp;
  return Math.min(ttlExp, expiresAt.getTime());
}

/**
 * `maxAge` (secondi) coerente con `exp`: arrotondato per DIFETTO, così il
 * cookie non sopravvive mai alla propria firma, e mai negativo (un valore < 0
 * è un cookie di sessione, cioè più longevo, non meno).
 */
export function shareAccessMaxAge(now: number, exp: number): number {
  return Math.max(0, Math.floor((exp - now) / 1000));
}

/** Verifica firma + scadenza. Un cookie storto vale quanto un cookie assente. */
function verified(value: string | undefined): ShareAccessPayload | null {
  if (!value) return null;
  return verifyShareAccess(value, shareAccessSecret());
}

/**
 * Sblocco corrente in un Server Component o in una Server Action. Il payload
 * ritornato è assegnabile a `ShareAccess`: si passa COSÌ COM'È alle funzioni
 * pubbliche del service, che ri-validano `shareId` e timbro password contro il
 * DB. L'`exp` in più viene ignorato.
 */
export async function readShareAccess(): Promise<ShareAccessPayload | null> {
  const store = await cookies();
  return verified(store.get(SHARE_ACCESS_COOKIE)?.value);
}

/** Come `readShareAccess`, ma in un Route Handler (che ha già la richiesta). */
export function readShareAccessFromRequest(
  request: NextRequest,
): ShareAccessPayload | null {
  return verified(request.cookies.get(SHARE_ACCESS_COOKIE)?.value);
}
