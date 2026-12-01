import crypto from "node:crypto";
import { toModuleAccessMap } from "@/lib/access-control/core";
import { platformDb } from "@/lib/db";
import { findActiveMember } from "./member";
import { hashToken } from "./token-hash";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import type { CurrentUser } from "./index";

/**
 * Token API per accesso programmatico (feature 14).
 * Formato presentato all'utente: `hub_<random>`; nel DB solo l'hash SHA-256.
 *
 * `ApiToken.kind` dice DOVE vale un token, ed è uno scope grossolano più che
 * un'etichetta (docs/epic/connettore-claude-mcp.md, Fase 3):
 *  - `api` — il Bearer di sempre, valido su tutte le route `/api/v1/*`;
 *  - `mcp` — vale SOLO sulla superficie del connettore: il Bearer di
 *    `/api/mcp` (Claude Code) e l'URL `/api/mcp/k/<token>` (claude.ai). Su
 *    `/api/v1/*` `resolveApiUser` lo rifiuta. È lo scope che rende sensato un
 *    token personale per il connettore: chi lo emette compare nell'audit come
 *    autore delle scritture, senza che quel token diventi anche una chiave per
 *    fatture, pagamenti e le altre cento route dell'API.
 *
 *  - `lead_form` — vale SOLO su `POST /api/v1/leads/intake`: lo usa il server
 *    di un sito per creare lead dal form contatti. Se il sito viene
 *    compromesso, la chiave crea lead e basta.
 *
 * Il prefisso `hub_mcp_` non è il controllo — quello è la colonna — ma rende
 * riconoscibile a occhio un token del connettore in un log o in un incolla.
 */

export const TOKEN_KIND_API = "api";
export const TOKEN_KIND_MCP = "mcp";
export const TOKEN_KIND_LEAD_FORM = "lead_form";

export type TokenKind = typeof TOKEN_KIND_API | typeof TOKEN_KIND_MCP | typeof TOKEN_KIND_LEAD_FORM;

const TOKEN_PREFIX: Record<TokenKind, string> = {
  api: "hub_",
  mcp: "hub_mcp_",
  lead_form: "hub_form_",
};

export { hashToken };

export function generateApiToken(
  kind: TokenKind = TOKEN_KIND_API,
): { token: string; tokenHash: string } {
  const token = `${TOKEN_PREFIX[kind]}${crypto.randomBytes(24).toString("base64url")}`;
  return { token, tokenHash: hashToken(token) };
}

/** Estrae il token Bearer da un header Authorization. */
export function parseBearer(authHeader: string | null): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match ? match[1] : null;
}

/**
 * Corpo comune dei due risolutori. `expected` è il canale ammesso: un token di
 * un canale diverso vale **null**, non un errore — chi chiama non deve poter
 * distinguere "token di un altro canale" da "token inesistente".
 *
 * Un token senza `expiresAt` vale fino alla revoca, anche sul canale `mcp`:
 * "senza scadenza" è una scelta esplicita di chi lo emette (default 90 giorni).
 */
async function resolveTokenUser(
  token: string,
  expected: TokenKind,
): Promise<CurrentUser | null> {
  const record = await platformDb.apiToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, revokedAt: true, expiresAt: true, userId: true, kind: true, organizationId: true },
  });
  if (!record || record.revokedAt) return null;
  if (record.kind !== expected) return null;
  if (record.expiresAt && record.expiresAt < new Date()) return null;

  const member = await findActiveMember(platformDb, record.userId, record.organizationId);
  if (!member) return null;

  await platformDb.apiToken.update({
    where: { id: record.id },
    data: { lastUsedAt: new Date() },
  });
  // `api`: il Bearer vale su /api/v1. La route MCP lo rimarca come "mcp",
  // perché la porta cambia anche a parità di token (vedi respondToMcp).
  return {
    ...member,
    via: "api",
    moduleAccess: toModuleAccessMap(member.moduleAccess),
    planModules: (await getEntitlements(member.organizationId)).modules,
  };
}

/**
 * Risolve l'utente da un header `Authorization: Bearer hub_…`.
 * Ritorna null se il token è assente, revocato, scaduto, **di canale `mcp`**,
 * o se l'utente non è attivo.
 */
export async function resolveApiUser(
  authHeader: string | null,
): Promise<CurrentUser | null> {
  const token = parseBearer(authHeader);
  if (!token) return null;
  return resolveTokenUser(token, TOKEN_KIND_API);
}

/**
 * Risolve l'utente da un token `mcp`, da qualunque delle due porte del
 * connettore arrivi: il path di `/api/mcp/k/<token>` o il Bearer di
 * `/api/mcp`. Accetta **solo** i token `mcp` — un token API normale incollato
 * nell'URL non funziona — e per contro `resolveApiUser` rifiuta i `mcp`: la
 * superficie del connettore e quella dell'API restano separate.
 */
export async function resolveMcpTokenUser(
  token: string | null | undefined,
): Promise<CurrentUser | null> {
  if (!token) return null;
  return resolveTokenUser(token, TOKEN_KIND_MCP);
}

/** Risolve l'utente da un token `lead_form` (Bearer di `/api/v1/leads/intake`); gli altri canali valgono null. */
export async function resolveLeadFormTokenUser(
  token: string | null | undefined,
): Promise<CurrentUser | null> {
  if (!token) return null;
  return resolveTokenUser(token, TOKEN_KIND_LEAD_FORM);
}
