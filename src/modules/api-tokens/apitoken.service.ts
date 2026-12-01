import {
  generateApiToken,
  TOKEN_KIND_LEAD_FORM,
  TOKEN_KIND_MCP,
} from "@/lib/auth/api-token";

/** Canali dei token intestati al service account: connettore MCP e form lead dei siti. */
export type ServiceTokenKind = typeof TOKEN_KIND_MCP | typeof TOKEN_KIND_LEAD_FORM;
import { NotFoundError } from "@/lib/errors";
import {
  hasModuleAccess,
  isOwner,
  requirePermission,
  type AuthUser,
} from "@/lib/permissions";
import { auditActor, writeAuditLog } from "@/modules/audit/audit.service";
import { createServiceAccount, getServiceAccount } from "@/modules/users/user.service";
import * as tokenRepo from "./apitoken.repository";
import {
  createMcpTokenSchema,
  createTokenSchema,
  MCP_TOKEN_DEFAULT_DAYS,
  type ApiTokenData,
} from "./apitoken.types";

/** Scadenza a N giorni da adesso. */
function fraGiorni(days: number): Date {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

/** Durata scelta → scadenza; "never" = nessuna (valido fino alla revoca). */
function scadenza(days: number | "never"): Date | null {
  return days === "never" ? null : fraGiorni(days);
}

export async function listTokens(actor: AuthUser): Promise<ApiTokenData[]> {
  requirePermission(actor.isActive);
  return tokenRepo.listForUser(actor.id);
}

/**
 * Token del connettore MCP intestati al service account. Li legge chi
 * amministra le impostazioni: la tabella sta lì, non nel profilo di nessuno,
 * perché il token non è personale.
 */
export async function listMcpTokens(
  actor: AuthUser,
  userId: string,
  kind: ServiceTokenKind = TOKEN_KIND_MCP,
): Promise<ApiTokenData[]> {
  requirePermission(hasModuleAccess(actor, "settings", "manage"));
  return tokenRepo.listForUserKind(userId, kind);
}

/**
 * Emette il token del connettore, intestato al **service account**.
 *
 * `createToken` intesta sempre il token a chi lo chiede, e per il connettore
 * sarebbe sbagliato: claude.ai agirebbe con i permessi (e comparirebbe
 * nell'audit) della persona che ha premuto il bottone, invece che con quelli
 * minimi del service account. Da qui il verbo separato, ristretto all'owner:
 * intestare credenziali a terzi è un privilegio a sé, non una variante di
 * "creo un mio token".
 *
 * Il destinatario **non è un parametro**. Con un `userId` in firma, la
 * promessa di docs/mcp.md ("un URL del connettore non vede fatture") starebbe
 * in piedi solo finché ogni chiamante ricorda di passare il service account:
 * il primo che passasse un altro id creerebbe in silenzio un URL-credenziale
 * col `moduleAccess` di quell'utente. Risolvendolo qui la promessa vale per
 * costruzione.
 *
 * L'audit registra ENTRAMBI gli id — chi lo ha emesso (`userId`) e per chi
 * (`forUserId`) — altrimenti la traccia direbbe che il service account si è
 * emesso un token da solo.
 *
 * Il `kind` sì è un parametro: sceglie solo DOVE vale il token (connettore o
 * form lead dei siti), mai a chi è intestato.
 */
export async function createConnectorToken(
  actor: AuthUser,
  input: unknown,
  kind: ServiceTokenKind = TOKEN_KIND_MCP,
): Promise<{ token: string; record: ApiTokenData }> {
  requirePermission(isOwner(actor), "Solo owner può emettere il token del connettore");
  // Emettere il primo token è attivare il connettore: l'account dell'azienda si
  // crea qui se manca (stessa funzione del bottone e dell'interruttore).
  const account = (await getServiceAccount(actor)) ?? (await createServiceAccount(actor));
  const userId = account.id;
  const data = createMcpTokenSchema.parse(input);
  const { token, tokenHash } = generateApiToken(kind);
  const record = await tokenRepo.create({
    userId,
    name: data.name,
    tokenHash,
    kind,
    expiresAt: scadenza(data.expiresInDays),
  });
  await writeAuditLog({
    ...auditActor(actor),
    action: "api_token.created",
    entityType: "ApiToken",
    entityId: record.id,
    after: { name: record.name, kind, forUserId: userId, expiresAt: record.expiresAt },
  });
  return { token, record };
}

/**
 * Revoca un token del connettore. `revokeToken` cerca fra i propri
 * (`findOwned`), e questi non sono di nessuno che possa premere il bottone:
 * serve un verbo separato, ristretto ai soli token `mcp` — da qui non si
 * revocano i token personali di qualcun altro.
 */
export async function revokeMcpToken(
  actor: AuthUser,
  id: string,
  kind: ServiceTokenKind = TOKEN_KIND_MCP,
): Promise<void> {
  requirePermission(hasModuleAccess(actor, "settings", "manage"));
  const existing = await tokenRepo.findByKind(id, kind);
  if (!existing) throw new NotFoundError("Token non trovato");
  await tokenRepo.revoke(id);
  await writeAuditLog({
    ...auditActor(actor),
    action: "api_token.revoked",
    entityType: "ApiToken",
    entityId: id,
    before: { name: existing.name, kind },
  });
}

/**
 * Crea un token personale. Il token in chiaro è restituito UNA sola volta (non
 * più recuperabile). Eredita i permessi del ruolo dell'utente.
 *
 * `kind: "mcp"` emette un token che vale **solo** sulla superficie del
 * connettore: è la forma da usare per Claude Code, perché tiene
 * l'attribuzione — l'audit nomina la persona che ha scritto — senza che quel
 * token sia anche una chiave per le cento route di `/api/v1`. Su quel canale
 * la scadenza non è opzionale: se non se ne indica una, ne prende una di
 * default invece di nascere eterno, a meno di chiedere "never" esplicitamente.
 */
export async function createToken(
  actor: AuthUser,
  input: unknown,
): Promise<{ token: string; record: ApiTokenData }> {
  requirePermission(actor.isActive);
  const data = createTokenSchema.parse(input);
  const perConnettore = data.kind === TOKEN_KIND_MCP;
  const { token, tokenHash } = generateApiToken(data.kind);
  const record = await tokenRepo.create({
    userId: actor.id,
    name: data.name,
    tokenHash,
    kind: data.kind,
    expiresAt:
      data.expiresInDays !== undefined
        ? scadenza(data.expiresInDays)
        : perConnettore
          ? (data.expiresAt ?? fraGiorni(MCP_TOKEN_DEFAULT_DAYS))
          : data.expiresAt,
  });
  await writeAuditLog({
    ...auditActor(actor),
    action: "api_token.created",
    entityType: "ApiToken",
    entityId: record.id,
    after: { name: record.name, kind: data.kind, expiresAt: record.expiresAt },
  });
  return { token, record };
}

export async function revokeToken(
  actor: AuthUser,
  id: string,
): Promise<void> {
  requirePermission(actor.isActive);
  const existing = await tokenRepo.findOwned(id, actor.id);
  if (!existing) throw new NotFoundError("Token non trovato");
  await tokenRepo.revoke(id);
  await writeAuditLog({
    ...auditActor(actor),
    action: "api_token.revoked",
    entityType: "ApiToken",
    entityId: id,
    before: { name: existing.name },
  });
}
