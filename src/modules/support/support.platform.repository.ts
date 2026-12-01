import { platformDb } from "@/lib/db";
import type { GrantRow } from "./support.repository";

/**
 * Lettura del consenso dal lato della piattaforma (pannello e sessione di supporto, task 15):
 * chi legge non ha l'azienda in contesto, quindi `platformDb` (BYPASSRLS) con `organizationId`
 * esplicito. Solo lettura: ogni scrittura del consenso passa dall'owner, con il client d'azienda.
 *
 * Il consenso vale solo se l'interruttore della piattaforma e' acceso: la condizione sta nella
 * stessa lettura, cosi' pannello, ingresso e controllo a ogni richiesta la rispettano insieme.
 */
export function findActiveGrant(organizationId: string, now: Date = new Date()): Promise<GrantRow | null> {
  return platformDb.supportAccessGrant.findFirst({
    where: {
      organizationId,
      revokedAt: null,
      expiresAt: { gt: now },
      organization: { subscription: { is: { supportAccessEnabled: true } } },
    },
    select: {
      id: true,
      grantedById: true,
      grantedAt: true,
      expiresAt: true,
      revokedAt: true,
      revokedById: true,
      lastEntryAt: true,
    },
    orderBy: { grantedAt: "desc" },
  });
}

/** L'interruttore della piattaforma per questa azienda; senza abbonamento e' spento. */
export async function isSupportEnabledFor(organizationId: string): Promise<boolean> {
  const sub = await platformDb.subscription.findUnique({ where: { organizationId }, select: { supportAccessEnabled: true } });
  return sub?.supportAccessEnabled ?? false;
}
