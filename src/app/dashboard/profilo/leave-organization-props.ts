import { requiredSecondFactor } from "@/lib/auth/second-factor";
import type { CurrentUser } from "@/lib/auth";
import { ATTACHMENT_CAP_BYTES, memberExportAttachmentBytes } from "@/modules/member-exit/member-exit.export";
import { getMemberExitSummary } from "@/modules/member-exit/member-exit.service";
import * as deletionRepo from "@/modules/org-deletion/org-deletion.repository";

export interface LeaveOrganizationCardProps {
  counts: { personalRecords: number; privateNotes: number; personalEmails: number; draftQuotesAsIssuer: number; assignedTasks: number };
  /** Ultimo owner attivo: non puo' uscire, deve passare la proprieta' o cancellare l'azienda. */
  lastOwner: boolean;
  /** Ha un'altra azienda: uscendo l'account resta per quelle. */
  keepsAccount: boolean;
  attachmentsOverCap: boolean;
  hasPassword: boolean;
  needsCode: boolean;
  returnTo: string;
}

/**
 * Le props della scheda "Scarica i tuoi dati e lascia l'azienda", o `null` se non va mostrata:
 * mai con un token o per un account macchina, mai dopo la Partenza della cancellazione dell'azienda, mai per un
 * amministratore della piattaforma. Unica per il Profilo e per /bloccato; l'azione e il service ricontrollano tutto.
 */
async function computeProps(actor: CurrentUser, returnTo: string): Promise<LeaveOrganizationCardProps | null> {
  if (actor.via !== "ui" || actor.isServiceAccount) return null;
  const deletion = await deletionRepo.getDeletion(actor.organizationId);
  if (deletion?.startedAt) return null;
  const summary = await getMemberExitSummary(actor);
  if (summary.blockers.includes("platform_admin") || summary.blockers.includes("service_account")) return null;
  const lastOwner = summary.blockers.includes("last_owner");
  const [bytes, hasPassword, secondFactor] = await Promise.all([
    lastOwner ? Promise.resolve(0) : memberExportAttachmentBytes(actor),
    deletionRepo.userHasPassword(actor.id),
    requiredSecondFactor(actor.id),
  ]);
  return {
    counts: summary.counts,
    lastOwner,
    keepsAccount: summary.hasOtherMembership === true,
    attachmentsOverCap: bytes > ATTACHMENT_CAP_BYTES,
    hasPassword,
    needsCode: secondFactor === "verify",
    returnTo,
  };
}

/** Come sopra, ma un guasto nasconde solo la scheda (con un log): la pagina resta su, `Esci` compreso. */
export async function leaveOrganizationCardProps(actor: CurrentUser, returnTo: string): Promise<LeaveOrganizationCardProps | null> {
  try {
    return await computeProps(actor, returnTo);
  } catch (error) {
    console.error("[member-exit] scheda Lascia l'azienda non calcolata:", error instanceof Error ? error.name : error);
    return null;
  }
}
