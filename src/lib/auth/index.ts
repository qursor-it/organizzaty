import { headers } from "next/headers";
import { cache } from "react";
import type { ModuleAccessLevel, Role } from "@/generated/prisma/client";
import type { ModuleKey } from "@/lib/access-control/modules";
import { toModuleAccessMap, type AuthChannel } from "@/lib/access-control/core";
import { supportModuleAccess } from "@/modules/support/support.modules";
import { platformDb } from "@/lib/db";
import { hasFeature } from "@/lib/edition";
import { OrganizationLockedError, UnauthorizedError } from "@/lib/errors";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { auth } from "@/auth";
import { findActiveMember, findDisabledModules } from "./member";
import { isStaleAfterPasswordChange } from "./password-change";
import { hasSupportCookie } from "./request-organization";

/**
 * Gestione della sessione lato server tramite NextAuth (JWT strategy).
 * Usare solo in contesti server (Server Action / Route Handler / RSC).
 *
 * getCurrentUser() e requireUser() hanno la stessa firma pubblica di prima:
 * nessun altro file dell'app deve cambiare.
 */

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  /** Account macchina (connettore): niente bypass di manage sulla privacy per-item. */
  isServiceAccount: boolean;
  /** Azienda in cui lavora: quella della sessione o del token, verificata sulla membership. */
  organizationId: string;
  moduleAccess: Partial<Record<ModuleKey, ModuleAccessLevel>>;
  /** Ultimo cambio della password; null se mai cambiata. */
  passwordChangedAt?: Date | null;
  /** Moduli inclusi nella fascia dell'azienda; `null` = tutti. */
  planModules?: ModuleKey[] | null;
  /** Moduli spenti dall'azienda dalle impostazioni. */
  disabledModules?: ModuleKey[];
  /** Da quale porta è arrivata la richiesta. Finisce in AuditLog.channel. */
  via?: AuthChannel;
  /** Solo nella sessione di supporto (`via === "support"`): quale consenso, quale azienda, fino a quando. */
  support?: { grantId: string; organizationName: string; until: Date };
}

/**
 * L'attore sintetico della sessione di supporto (task 15), se la richiesta porta un cookie che regge
 * a tutti i controlli. E' l'amministratore della piattaforma, ma nell'azienda del cliente, `member`
 * e `isServiceAccount` (niente bypass di "manage" sulla privacy per elemento), con `read` sui soli
 * moduli di lavoro e `none` su tutti gli altri. Non si passa da `findActiveMember`: l'amministratore
 * non e' membro di quell'azienda. Senza cookie non costa niente.
 */
async function supportActorOrNull(): Promise<CurrentUser | null | "none"> {
  if (!hasFeature("supportAccess") || !(await hasSupportCookie())) return "none";
  const { resolveSupportState } = await import("@/modules/support/support.session");
  const { session: support, failed } = await resolveSupportState();
  // Cookie firmato da noi ma controllo in errore: nessun attore. Ricadere su `auth()` darebbe
  // l'amministratore owner della sua azienda, mentre un secondo controllo (route handler e server
  // action non memoizzano) potrebbe poi dare l'azienda del cliente.
  if (failed) return null;
  if (!support) return "none";
  return {
    id: support.adminId,
    name: support.adminName,
    email: support.adminEmail,
    role: "member",
    isActive: true,
    isServiceAccount: true,
    organizationId: support.organizationId,
    moduleAccess: supportModuleAccess(),
    planModules: (await getEntitlements(support.organizationId)).modules,
    disabledModules: await findDisabledModules(support.organizationId),
    via: "support",
    support: { grantId: support.grantId, organizationName: support.organizationName, until: support.until },
  };
}

/**
 * Utente corrente dalla sessione NextAuth (o da API token come fallback).
 *
 * Memoizzato per-richiesta con `cache()`. Ri-valida isActive dal DB ad ogni
 * richiesta per garantire revoca immediata degli accessi. Include i livelli
 * di autorizzazione granulare per modulo (vedi src/lib/access-control/).
 */
export const getCurrentUser = cache(
  async (): Promise<CurrentUser | null> => {
    const supportActor = await supportActorOrNull();
    if (supportActor !== "none") return supportActor;
    const session = await auth();
    if (session?.user?.id) {
      // Il JWT porta l'azienda ma da solo non autorizza: la membership in quell'azienda
      // deve esistere ancora, altrimenti la sessione non vale più.
      const member = await findActiveMember(platformDb, session.user.id, session.user.organizationId);
      // Password cambiata dopo il login (recupero): la sessione non vale piu', e non si ripiega
      // sul token API. Il token API invece non si revoca (vale per sé nel ramo sotto).
      if (member && isStaleAfterPasswordChange(member.passwordChangedAt, session.user.issuedAt)) return null;
      if (member) {
        return {
          ...member,
          via: "ui",
          moduleAccess: toModuleAccessMap(member.moduleAccess),
          planModules: (await getEntitlements(member.organizationId)).modules,
        };
      }
    }

    // Fallback: autenticazione via API token (Authorization: Bearer hub_...)
    const { resolveApiUser } = await import("./api-token");
    const headerStore = await headers();
    return resolveApiUser(headerStore.get("authorization"));
  },
);

/**
 * Come getCurrentUser ma lancia UnauthorizedError se non autenticato/attivo, e
 * OrganizationLockedError se l'azienda non e' in `trial` o `active`. Con `allowLocked` passano
 * `locked` e `suspended` (esportazione, uscita, lettura dello stato), mai `deleting`. Con `allowDeleting` passa anche
 * `deleting`: solo per le rotte dell'esportazione e per l'annullo dell'owner (il cancello della Partenza sta altrove).
 * `getCurrentUser` non controlla niente: il layout deve poterlo chiamare per mostrare la pagina di blocco.
 */
export async function requireUser(options?: { allowLocked?: boolean; allowDeleting?: boolean }): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw new UnauthorizedError();
  // La sessione di supporto legge anche un'azienda bloccata: e' in sola lettura per costruzione.
  if (user.via !== "support") {
    const e = await getEntitlements(user.organizationId);
    const passes = e.state === "deleting" ? options?.allowDeleting === true : options?.allowLocked === true;
    if (!e.writable && !passes) {
      throw new OrganizationLockedError(e.state as "locked" | "suspended" | "deleting", e.lockedSince);
    }
  }
  return user;
}

// Re-export per backward compatibility con i file che importano da @/lib/auth
export { hashPassword, verifyPassword } from "./password";
export { signSession, verifySession, SESSION_TTL_MS } from "./session";
