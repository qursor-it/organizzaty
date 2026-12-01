import { toModuleAccessMap, type AuthUser } from "@/lib/access-control/core";
import { findActiveMember } from "@/lib/auth/member";
import { isStaleAfterPasswordChange } from "@/lib/auth/password-change";
import { verifyCollabTicket } from "@/lib/auth/session";
import { platformDb } from "./prisma";

/**
 * Risolve l'utente autenticato a partire dal ticket firmato emesso da
 * `GET /api/v1/collab/ticket` (vedi src/app/api/v1/collab/ticket/route.ts).
 *
 * Stesso secret HMAC dell'app (`AUTH_SECRET`/`NEXTAUTH_SECRET`): il ticket è
 * stateless, quindi qui basta riverificarne firma e scadenza. Il ticket porta
 * l'azienda in cui l'utente lavorava: la membership si cerca **in quell'azienda**
 * (ruolo e permessi sono della membership), e senza membership il ticket non
 * vale. Ricarica comunque utente + permessi dal DB a ogni autenticazione
 * (revoca immediata se l'utente viene disattivato o cancellato dopo l'emissione).
 *
 * Include `name` (stesso fallback `name || email` della ticket route) per la
 * presenza (presence.ts) e `organizationId`, che `onAuthenticate` confronta con
 * l'azienda del documento e mette nel contesto della connessione.
 */
export async function resolveAuthUserFromTicket(
  token: string,
): Promise<(AuthUser & { name: string; organizationId: string }) | null> {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!secret) return null;

  const payload = verifyCollabTicket(token, secret);
  if (!payload) return null;

  const member = await findActiveMember(platformDb, payload.userId, payload.organizationId);
  if (!member) return null;
  // Password cambiata dopo l'emissione del ticket: la sessione che l'ha chiesto non vale piu'.
  if (isStaleAfterPasswordChange(member.passwordChangedAt, payload.iat)) return null;

  return {
    id: member.id,
    role: member.role,
    isActive: member.isActive,
    moduleAccess: toModuleAccessMap(member.moduleAccess),
    disabledModules: member.disabledModules,
    name: member.name || member.email,
    isServiceAccount: member.isServiceAccount,
    organizationId: member.organizationId,
  };
}
