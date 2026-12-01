import type { ModuleAccessLevel, Role } from "@/generated/prisma/client";
import { isToggleableModule, type ModuleKey } from "@/lib/access-control/modules";
import { platformDb, type PlatformDbClient } from "@/lib/db";

/** Utente attivo con ruolo e permessi della sua membership. */
export interface ActiveMember {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  isServiceAccount: boolean;
  /** Azienda della membership trovata. */
  organizationId: string;
  role: Role;
  moduleAccess: { module: string; level: ModuleAccessLevel }[];
  /** Ultimo cambio della password (recupero): le sessioni aperte prima non valgono piu'. Null = mai cambiata. */
  passwordChangedAt: Date | null;
  /** Moduli spenti dall'azienda dalle impostazioni (`OrganizationSettings.disabledModules`). */
  disabledModules: ModuleKey[];
}

/**
 * Solo moduli aggiuntivi: una chiave che non esiste più, o un modulo core finito
 * nell'elenco (archivio importato, dati vecchi), non deve spegnere niente.
 */
export function toDisabledModules(raw: readonly string[] | null | undefined): ModuleKey[] {
  return (raw ?? []).filter((m): m is ModuleKey => isToggleableModule(m));
}

/**
 * Carica chi sta entrando (sessione, token API, ticket del collab) con la sua
 * membership. Con `organizationId` cerca la membership in quell'azienda (un
 * token vale per una sola azienda); senza, prende la membership dell'utente:
 * in A2 ce n'è una sola (regola del codice), la più vecchia se mai fossero
 * di più. Null se l'utente non c'è, è disattivato o cancellato, o non ha una
 * membership. `db` è il client senza estensione: qui non c'è ancora un'azienda.
 */
export async function findActiveMember(
  db: PlatformDbClient,
  userId: string,
  organizationId?: string,
): Promise<ActiveMember | null> {
  const user = await db.user.findFirst({
    where: { id: userId, deletedAt: null, isActive: true },
    select: {
      id: true,
      name: true,
      email: true,
      isActive: true,
      isServiceAccount: true,
      passwordChangedAt: true,
      memberships: {
        where: organizationId ? { organizationId } : {},
        orderBy: { createdAt: "asc" },
        take: 1,
        select: {
          organizationId: true,
          role: true,
          moduleAccess: { select: { module: true, level: true } },
          // Nella stessa query: spegnere un modulo vale dalla richiesta successiva, senza cache.
          organization: { select: { settings: { select: { disabledModules: true } } } },
        },
      },
    },
  });
  const membership = user?.memberships[0];
  if (!user || !membership) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    isActive: user.isActive,
    isServiceAccount: user.isServiceAccount,
    organizationId: membership.organizationId,
    role: membership.role,
    moduleAccess: membership.moduleAccess,
    passwordChangedAt: user.passwordChangedAt,
    disabledModules: toDisabledModules(membership.organization.settings?.disabledModules),
  };
}

/** Moduli spenti di un'azienda, per chi non passa da `findActiveMember` (sessione di supporto). */
export async function findDisabledModules(organizationId: string): Promise<ModuleKey[]> {
  const row = await platformDb.organizationSettings.findUnique({
    where: { organizationId },
    select: { disabledModules: true },
  });
  return toDisabledModules(row?.disabledModules);
}

/** L'azienda della membership dell'utente (la più vecchia): per il JWT delle sessioni che non l'hanno. */
export async function organizationOfUser(userId: string): Promise<string | null> {
  const membership = await platformDb.membership.findFirst({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { organizationId: true },
  });
  return membership?.organizationId ?? null;
}
