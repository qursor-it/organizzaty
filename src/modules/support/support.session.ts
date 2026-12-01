import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { cache } from "react";
import { sessionCacheKey } from "@/lib/auth/request-organization";
import { hasFeature } from "@/lib/edition";
import { checkPlatformAdmin } from "@/lib/platform/as-platform";
import { SUPPORT_CHECK_CACHE_MS, SUPPORT_COOKIE } from "./support.constants";
import { clearSupportCookie } from "./support.cookie-store";
import { verifySupportCookie, type SupportCookiePayload } from "./support.cookie";
import { findActiveGrant, isSupportEnabledFor } from "./support.platform.repository";
import { findOrganizationName } from "./support.session.repository";

export { SUPPORT_COOKIE } from "./support.constants";
export { clearSupportCookie } from "./support.cookie-store";

/**
 * La sessione di supporto in corso, dopo tutti i controlli. Il cookie da solo non basta: a ogni
 * richiesta si verificano firma, scadenza, amministratore (sessione NextAuth con mfa, flag, TOTP
 * confermato, utente attivo) e consenso (esiste, non revocato, non scaduto, stessa azienda).
 * Se uno qualunque manca il cookie si ignora e si cancella, e la richiesta prosegue come
 * una richiesta normale dell'amministratore, nel suo contesto e non in quello del cliente.
 */
export interface SupportSession {
  adminId: string;
  adminName: string;
  adminEmail: string;
  organizationId: string;
  organizationName: string;
  grantId: string;
  sid: string;
  /** Fine della sessione: il minimo tra la scadenza del cookie e quella del consenso. */
  until: Date;
}

export function supportSecret(): string | null {
  return process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET ?? null;
}

async function readCookie(): Promise<string | null> {
  try {
    return (await cookies()).get(SUPPORT_COOKIE)?.value ?? null;
  } catch {
    return null; // fuori da una richiesta Next
  }
}

/** Il payload del cookie della richiesta se la firma torna (scaduto o no), senza altri controlli. */
export async function readSupportCookiePayload(): Promise<SupportCookiePayload | null> {
  const raw = await readCookie();
  const secret = supportSecret();
  if (!raw || !secret) return null;
  return verifySupportCookie(raw, secret);
}

async function verifyAgainstDatabase(raw: string): Promise<SupportSession | null> {
  const secret = supportSecret();
  const payload = secret ? verifySupportCookie(raw, secret) : null;
  if (!payload) {
    await clearSupportCookie(); // firma sbagliata o manomesso: niente da registrare, non e' una nostra sessione
    return null;
  }
  const fail = async (reason: string): Promise<null> => {
    await clearSupportCookie();
    const { recordSessionEnd } = await import("./support.session.service");
    await recordSessionEnd(payload, reason);
    return null;
  };
  if (payload.exp <= Date.now()) return fail("scaduta");
  const admin = await checkPlatformAdmin();
  if (!admin || admin.id !== payload.adminId) return fail("amministratore non valido");
  const grant = await findActiveGrant(payload.organizationId);
  if (!grant || grant.id !== payload.grantId) {
    // `findActiveGrant` non da' il consenso anche con l'interruttore spento: il motivo si distingue solo qui.
    return fail((await isSupportEnabledFor(payload.organizationId)) ? "consenso non piu' valido" : "accesso del supporto spento");
  }
  const organizationName = await findOrganizationName(payload.organizationId);
  if (organizationName === null) return fail("azienda inesistente");
  return {
    adminId: admin.id,
    adminName: admin.name,
    adminEmail: admin.email,
    organizationId: payload.organizationId,
    organizationName,
    grantId: grant.id,
    sid: payload.sid,
    until: new Date(Math.min(payload.exp, grant.expiresAt.getTime())),
  };
}

const MAX_ENTRIES = 1_000;
const outcomes = new Map<string, { at: number; state: Promise<SupportState> }>();

/** Solo per i test: dimentica gli esiti dei controlli sul database. */
export function clearSupportCache(): void {
  outcomes.clear();
}

/**
 * L'esito dei controlli. `failed` e' vero solo quando il cookie regge per firma ma il controllo e'
 * andato in errore (database, rete): la sessione non si apre (`session` null) ma la richiesta resta
 * in sola lettura, mai scrivibile. Un cookie scaduto, revocato o manomesso NON e' un errore.
 */
export interface SupportState {
  session: SupportSession | null;
  failed: boolean;
}

async function resolveState(): Promise<SupportState> {
  if (!hasFeature("supportAccess")) return { session: null, failed: false };
  const raw = await readCookie();
  if (!raw) return { session: null, failed: false };
  const secret = supportSecret();
  const signedByUs = secret ? verifySupportCookie(raw, secret) !== null : false;
  let key = "";
  try {
    key = createHash("sha256")
      .update(`${raw}|${(await sessionCacheKey()) ?? ""}`)
      .digest("hex");
    const now = Date.now();
    const hit = outcomes.get(key);
    if (hit && now - hit.at < SUPPORT_CHECK_CACHE_MS) return await hit.state;
    if (outcomes.size >= MAX_ENTRIES) {
      for (const [k, v] of outcomes) if (now - v.at >= SUPPORT_CHECK_CACHE_MS) outcomes.delete(k);
      if (outcomes.size >= MAX_ENTRIES) outcomes.clear();
    }
    const state = verifyAgainstDatabase(raw).then((session): SupportState => ({ session, failed: false }));
    outcomes.set(key, { at: now, state });
    return await state;
  } catch (error) {
    // Fallisce chiuso: un errore nei controlli non apre mai la sessione, e non la rende scrivibile.
    console.error("[support] controllo della sessione fallito:", error instanceof Error ? error.name : "errore");
    if (key) outcomes.delete(key);
    return { session: null, failed: signedByUs };
  }
}

/**
 * Lo stato di supporto della richiesta. `cache()` lo fissa una volta per richiesta SOLO nelle
 * pagine (render React): nelle route API e nelle server action non memoizza, quindi lo stesso
 * controllo puo' dare esiti diversi nella stessa richiesta. Per questo chi decide l'attore
 * (`getCurrentUser`) e chi decide l'azienda (`requestOrganizationId`) trattano `failed` allo stesso
 * modo: nessun attore e nessuna azienda, mai un ripiego sull'amministratore. Sotto, l'esito dei
 * controlli sul database resta in cache pochi secondi tra richieste diverse (coppia cookie di
 * supporto e cookie di sessione).
 */
export const resolveSupportState = cache(resolveState);

/**
 * La sessione di supporto della richiesta, o null. Una revoca o la perdita del flag valgono entro
 * SUPPORT_CHECK_CACHE_MS; un errore nei controlli da' null (vedi `resolveSupportState` per la
 * sola lettura che resta).
 */
export async function resolveSupportSession(): Promise<SupportSession | null> {
  return (await resolveSupportState()).session;
}
