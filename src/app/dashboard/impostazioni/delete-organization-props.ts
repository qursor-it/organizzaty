import { requiredSecondFactor } from "@/lib/auth/second-factor";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import type { CurrentUser } from "@/lib/auth";
import { isOwner } from "@/lib/permissions";
import { deletionNoticesReady } from "@/modules/org-deletion/org-deletion.notices";
import * as deletionRepo from "@/modules/org-deletion/org-deletion.repository";

export interface DeleteOrganizationCardProps {
  organizationName: string;
  graceDays: number;
  hasPassword: boolean;
  needsCode: boolean;
  returnTo: string;
}

/**
 * Le props della scheda "Cancella l'azienda", o `null` se non va mostrata: solo l'owner, solo dove l'edizione
 * ha il ciclo di vita dell'account, mai per l'azienda di default, solo con l'esecuzione accesa
 * e gli avvisi pronti. Unica per le Impostazioni e per /bloccato; l'azione e il service ricontrollano tutto.
 */
export async function deleteOrganizationCardProps(actor: CurrentUser, returnTo: string): Promise<DeleteOrganizationCardProps | null> {
  if (!isOwner(actor)) return null;
  if (actor.organizationId === DEFAULT_ORGANIZATION_ID || !deletionNoticesReady()) return null;
  const settings = await deletionRepo.getDeletionSettings();
  if (!settings.runEnabled) return null;
  const [organizationName, hasPassword, secondFactor] = await Promise.all([
    deletionRepo.getOrganizationName(actor.organizationId),
    deletionRepo.userHasPassword(actor.id),
    requiredSecondFactor(actor.id),
  ]);
  return {
    organizationName: organizationName ?? "",
    graceDays: settings.graceDays,
    hasPassword,
    needsCode: secondFactor === "verify",
    returnTo,
  };
}
