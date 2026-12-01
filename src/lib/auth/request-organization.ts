import { createHash } from "node:crypto";
import { cookies, headers } from "next/headers";
import { platformDb } from "@/lib/db";
import { hasFeature } from "@/lib/edition";
import { SUPPORT_COOKIE } from "@/modules/support/support.constants";
import { hashToken } from "./api-token";

/**
 * L'azienda della richiesta Next in corso, per l'estensione Prisma.
 *
 * React `cache()` non memoizza nelle route API e nelle server action, e
 * layout, pagina e metadati girano in catene separate: per questo l'azienda
 * non si "imposta" una volta, si ricava a ogni domanda, senza query:
 * - sessione: dal JWT (src/auth.ts), firmato e cifrato da NextAuth, con una
 *   cache per cookie di sessione (vedi sotto);
 * - token API: l'azienda del token, che non cambia mai (cache in memoria).
 * Il JWT da solo non autorizza: getCurrentUser verifica la membership.
 *
 * Fuori da una richiesta Next (script, test, sidecar) `headers()` lancia:
 * si risponde null e decide il chiamante.
 */
const MAX_TOKENS = 5_000;
const tokenOrganizations = new Map<string, string | null>();

/**
 * Cache dell'azienda della sessione, per cookie di sessione.
 *
 * Ogni query su dati di un'azienda chiede l'azienda, e `auth()` a ogni
 * domanda decifra il JWT e, per le sessioni vecchie (senza azienda nel JWT),
 * legge anche la membership dal database. Una richiesta pesante fa decine di
 * query: qui si paga una volta ogni pochi minuti per cookie.
 *
 * Perché è sicura:
 * - il cookie è cifrato e firmato da NextAuth: un valore identico è un
 *   payload identico, già verificato dalla prima `auth()`; qualunque modifica
 *   cambia l'hash, manca la cache e `auth()` rifà la verifica;
 * - la voce scade al più tardi tra 5 minuti e mai dopo la scadenza della
 *   sessione, quindi una sessione scaduta non resta valida qui;
 * - il JWT non ha mai autorizzato nulla da solo: getCurrentUser verifica la
 *   membership nel database a ogni richiesta, la cache salta solo la
 *   decifratura;
 * - il logout toglie il cookie: senza cookie non c'è chiave, quindi nessun hit;
 * - la chiave è l'hash SHA-256, il cookie in chiaro non resta in memoria.
 */
const MAX_SESSIONS = 10_000;
const SESSION_TTL_MS = 5 * 60 * 1000;
const sessionOrganizations = new Map<string, { organizationId: string; expiresAt: number }>();

/** Solo per i test: svuota le cache dei token e delle sessioni. */
export function clearRequestOrganizationCache(): void {
  tokenOrganizations.clear();
  sessionOrganizations.clear();
}

/**
 * Chiave di cache dal cookie di sessione NextAuth v5 (`authjs.session-token`,
 * con prefisso `__Secure-` su https), eventualmente spezzato in `.0`, `.1`...
 * Le parti si concatenano in ordine numerico. Null se non c'è il cookie.
 */
export async function sessionCacheKey(): Promise<string | null> {
  let all: { name: string; value: string }[];
  try {
    all = (await cookies()).getAll();
  } catch {
    return null;
  }
  const parts: { name: string; value: string; secure: boolean; index: number }[] = [];
  for (const { name, value } of all) {
    const match = name.match(/^(__Secure-)?authjs\.session-token(?:\.(\d+))?$/);
    if (!match) continue;
    parts.push({ name, value, secure: Boolean(match[1]), index: match[2] ? Number(match[2]) : -1 });
  }
  if (parts.length === 0) return null;
  parts.sort((a, b) => Number(b.secure) - Number(a.secure) || a.index - b.index);
  return createHash("sha256")
    .update(parts.map((p) => `${p.name}=${p.value}`).join("\n"))
    .digest("hex");
}

function rememberSession(key: string, organizationId: string, sessionExpires: string | undefined): void {
  const now = Date.now();
  const sessionEnd = sessionExpires ? Date.parse(sessionExpires) : Number.NaN;
  if (Number.isNaN(sessionEnd)) return; // senza scadenza certa non si memorizza
  const expiresAt = Math.min(sessionEnd, now + SESSION_TTL_MS);
  if (expiresAt <= now) return;
  if (sessionOrganizations.size >= MAX_SESSIONS) {
    for (const [k, v] of sessionOrganizations) if (v.expiresAt <= now) sessionOrganizations.delete(k);
    if (sessionOrganizations.size >= MAX_SESSIONS) sessionOrganizations.clear();
  }
  sessionOrganizations.set(key, { organizationId, expiresAt });
}

/** `auth` di NextAuth, importato una volta sola: query in parallelo non rifanno l'import dinamico. */
let authFn: (typeof import("@/auth"))["auth"] | undefined;
async function loadAuth() {
  authFn ??= (await import("@/auth")).auth;
  return authFn;
}

export async function requestOrganizationId(): Promise<string | null> {
  let authorization: string | null;
  try {
    authorization = (await headers()).get("authorization");
  } catch {
    return null; // fuori da una richiesta Next
  }

  // Import dinamico: si arriva qui solo dentro una richiesta Next, e unit
  // test e script non devono caricare next-auth.
  // Con il cookie di supporto l'azienda e' quella del consenso (se regge ai controlli) e la cache
  // dell'azienda si salta del tutto: ne' per il cliente ne' dopo l'uscita si deve poter restare
  // nel contesto sbagliato.
  const supportCookie = await hasSupportCookie();
  if (supportCookie && hasFeature("supportAccess")) {
    const { resolveSupportState } = await import("@/modules/support/support.session");
    const state = await resolveSupportState();
    if (state.session) return state.session.organizationId;
    // Controllo in errore: nessuna azienda (mai quella dell'amministratore, ne' un secondo esito).
    if (state.failed) return null;
  }
  const key = supportCookie ? null : await sessionCacheKey();
  const cached = key ? sessionOrganizations.get(key) : undefined;
  if (cached && cached.expiresAt > Date.now()) return cached.organizationId;
  const session = await (await loadAuth())();
  const organizationId = session?.user?.organizationId;
  if (organizationId) {
    if (key) rememberSession(key, organizationId, session?.expires);
    return organizationId;
  }

  const bearer = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!bearer) return null;
  const tokenHash = hashToken(bearer);
  if (!tokenOrganizations.has(tokenHash)) {
    const token = await platformDb.apiToken.findUnique({ where: { tokenHash }, select: { organizationId: true } });
    if (tokenOrganizations.size >= MAX_TOKENS) tokenOrganizations.clear();
    tokenOrganizations.set(tokenHash, token?.organizationId ?? null);
  }
  return tokenOrganizations.get(tokenHash) ?? null;
}

/** C'e' il cookie della sessione di supporto (firmato o no: qui non si verifica niente)? */
export async function hasSupportCookie(): Promise<boolean> {
  try {
    return (await cookies()).has(SUPPORT_COOKIE);
  } catch {
    return false; // fuori da una richiesta Next
  }
}

/**
 * `support` se la richiesta porta un cookie di supporto che regge ai controlli (firma, scadenza,
 * consenso, amministratore), altrimenti `normal`. Senza cookie non costa niente.
 */
export async function requestAccessMode(): Promise<"normal" | "support"> {
  if (!(await hasSupportCookie())) return "normal";
  const { resolveSupportState } = await import("@/modules/support/support.session");
  const state = await resolveSupportState();
  // Cookie valido per firma ma controllo in errore: la sola lettura resta (fallire chiusi).
  return state.session || state.failed ? "support" : "normal";
}
