import type { Prisma } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { createUnlimitedActiveSubscription } from "@/modules/subscriptions/subscription.service";

/**
 * Aziende per gli integration test. Ogni azienda nasce con il suo abbonamento (attivo, senza
 * limiti): senza, `getEntitlements` fallisce chiuso e, dal momento che la guardia legge lo
 * stato a ogni scrittura, nessun test potrebbe scrivere. Si chiude con le funzioni di
 * cancellazione qui sotto: `Subscription` ha la FK Restrict verso `Organization`, quindi
 * le righe collegate vanno tolte per prime. I test che provano proprio piani e stati creano la
 * `Subscription` da se' (con `platformDb.organization.create`).
 */

export async function createTestOrganization(args: Prisma.OrganizationCreateArgs) {
  const organization = await platformDb.organization.create(args);
  await createUnlimitedActiveSubscription(organization.id);
  return organization;
}

/** Accende l'accesso del supporto (spento di default, lo decide la piattaforma) per le aziende di un test. */
export async function enableSupportAccess(...organizationIds: string[]) {
  await platformDb.subscription.updateMany({ where: { organizationId: { in: organizationIds } }, data: { supportAccessEnabled: true } });
}

type OrganizationIdFilter = { id: string | { in: string[] } };

function organizationIdFilter(where: OrganizationIdFilter) {
  const { id } = where;
  return { organizationId: typeof id === "string" ? id : { in: id.in } };
}

export async function deleteTestOrganization(args: { where: { id: string } }) {
  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
  return platformDb.$transaction(async (tx) => {
    await tx.subscription.deleteMany({ where: organizationIdFilter(args.where) });
    await tx.notification.deleteMany({ where: organizationIdFilter(args.where) });
    await tx.organizationSettings.deleteMany({ where: organizationIdFilter(args.where) });
    return tx.organization.delete(args);
  });
}

export async function deleteTestOrganizations(args: { where: OrganizationIdFilter }) {
  // Insieme o niente: se la cancellazione delle aziende fallisce non restano aziende senza abbonamento.
  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
  return platformDb.$transaction(async (tx) => {
    await tx.subscription.deleteMany({ where: organizationIdFilter(args.where) });
    // L'uscita di un membro scrive notifiche member_left nell'azienda: FK Restrict.
    await tx.notification.deleteMany({ where: organizationIdFilter(args.where) });
    await tx.organizationSettings.deleteMany({ where: organizationIdFilter(args.where) });
    return tx.organization.deleteMany(args);
  });
}
