import { PermissionDeniedError } from "@/lib/errors";
import { currentOrganizationId } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import { canEditSettings } from "@/modules/settings/settings.permissions";
import { getEntitlements } from "./subscription.entitlements";
import { getStorageUsedBytes } from "./subscription.storage";
import type { AccessState } from "./subscription.state";
import { countActiveSeats } from "./subscription.users";

export interface PlanUsage {
  planName: string;
  /** true finche' i valori della fascia sono quelli di prova del seed. */
  provisional: boolean;
  state: AccessState;
  trialEndsAt: Date | null;
  /** Giorni interi che mancano alla fine della prova; `null` se non e' in prova. */
  daysLeft: number | null;
  storage: { usedBytes: number; limitBytes: number | null };
  users: { used: number; limit: number | null };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Fascia, stato e consumi dell'azienda di chi chiama, per la scheda «Piano e consumi».
 * Li vedono owner e admin (`canEditSettings`): sono informazioni di spesa. Vale per l'azienda
 * del contesto, mai per un'altra.
 */
export async function getPlanUsage(actor: AuthUser, now: Date = new Date()): Promise<PlanUsage> {
  if (!canEditSettings(actor)) throw new PermissionDeniedError("Piano e consumi sono visibili a owner e admin");
  const organizationId = await currentOrganizationId();
  const [entitlements, usedBytes, seats] = await Promise.all([
    getEntitlements(organizationId, now),
    getStorageUsedBytes(organizationId),
    countActiveSeats(organizationId),
  ]);
  const daysLeft =
    entitlements.state === "trial" && entitlements.trialEndsAt
      ? Math.max(0, Math.ceil((entitlements.trialEndsAt.getTime() - now.getTime()) / DAY_MS))
      : null;
  return {
    planName: entitlements.planName,
    provisional: entitlements.provisional,
    state: entitlements.state,
    trialEndsAt: entitlements.trialEndsAt,
    daysLeft,
    storage: { usedBytes, limitBytes: entitlements.limits.storageBytes },
    users: { used: seats, limit: entitlements.limits.users },
  };
}
