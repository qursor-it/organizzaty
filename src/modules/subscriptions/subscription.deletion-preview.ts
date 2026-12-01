import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { lockedConversionDue, requestStartGate } from "./subscription.cron";
import { findPlatformSettings, listOrganizationNames, listDueDeletions, listSubscriptionsWithPlan, findSubscriptionWithPlan } from "./subscription.repository";
import { computeAccessState } from "./subscription.state";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface DeletionPreviewItem {
  organizationId: string;
  name: string;
  /** Il giro la eseguirebbe adesso (interruttori accesi e avviso finale valido); altrimenti e' solo candidata. */
  ready: boolean;
}

export interface DeletionPreview {
  /** Blocchi oltre i giorni: quelli che `autoDeleteLocked` trasformerebbe in cancellazione. */
  lockedExpired: DeletionPreviewItem[];
  /** Richieste con la data passata (o gia' partite): quelle che `deletionRunEnabled` eseguirebbe. */
  dueRequests: DeletionPreviewItem[];
}

/**
 * Sola lettura: le aziende che il prossimo giro del cron sceglierebbe. Riusa le stesse regole del passo "cancellazioni"
 * (`lockedConversionDue`, `requestStartGate`). `ready` dice se il giro la eseguirebbe adesso con le impostazioni attuali;
 * le candidate non pronte aspettano un interruttore o l'avviso finale.
 */
export async function previewDeletions(now: Date): Promise<DeletionPreview> {
  const settings = await findPlatformSettings();
  if (!settings) throw new Error("Riga PlatformSettings mancante");
  const lockedExpired: DeletionPreviewItem[] = [];
  for (const sub of await listSubscriptionsWithPlan()) {
    if (sub.organizationId === DEFAULT_ORGANIZATION_ID) continue;
    const access = computeAccessState(sub, now);
    if (access.state !== "locked" || !access.lockedSince) continue;
    if (now.getTime() - access.lockedSince.getTime() < settings.lockedDeleteDays * DAY_MS) continue;
    lockedExpired.push({
      organizationId: sub.organizationId,
      name: "",
      ready: settings.deletionRunEnabled && settings.autoDeleteLocked && lockedConversionDue(sub, settings, now),
    });
  }
  const dueRequests: DeletionPreviewItem[] = [];
  for (const d of await listDueDeletions(now)) {
    if (d.organizationId === DEFAULT_ORGANIZATION_ID) continue;
    const gate = d.startedAt || d.origin === "restore" ? "start" : requestStartGate(await findSubscriptionWithPlan(d.organizationId), settings, now);
    dueRequests.push({ organizationId: d.organizationId, name: "", ready: settings.deletionRunEnabled && gate === "start" });
  }
  const names = await listOrganizationNames([...lockedExpired, ...dueRequests].map((i) => i.organizationId));
  for (const i of [...lockedExpired, ...dueRequests]) i.name = names.get(i.organizationId) ?? i.organizationId;
  return { lockedExpired, dueRequests };
}
