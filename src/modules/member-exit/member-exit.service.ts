import { flushErasureEventsAt } from "@/modules/account-erasure/erasure-ledger";
import type { PlatformDbClient, TxClient } from "@/lib/db";
import { confirmSensitiveAction } from "@/lib/auth/recent-auth";
import { ConflictError, NotFoundError, PermissionDeniedError, ValidationError } from "@/lib/errors";
import { currentOrganizationId } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import { normalizeEmail } from "@/lib/email";
import { publishTopic, userTopic } from "@/lib/collab/publish";
import { enqueueMail } from "@/modules/mailer/mail-queue";
import type { MailMessage } from "@/modules/mailer/mailer.service";
import { renderDeletion } from "@/modules/mailer/templates";
import { recordPlatformAudit } from "@/modules/platform/platform-audit";
import { applyMemberExit } from "./member-exit.apply";
import { MEMBER_EXIT_RULES } from "./member-exit.rules";
import * as repo from "./member-exit.repository";

export type ExitBlocker = "last_owner" | "platform_admin" | "service_account";

export interface MemberExitHooks {
  confirm?: typeof confirmSensitiveAction;
  now?: Date;
  /** Invio delle email dopo il commit (di default la coda del mailer). */
  sendMail?: (message: MailMessage) => void;
}

export const MEMBER_EXIT_REDIRECT = "/login?uscito=1";
/** Uscita da un'azienda restando in un'altra: l'account non e' stato cancellato (testo diverso nel login). */
export const MEMBER_EXIT_KEPT_REDIRECT = "/login?uscito=2";
/** L'azione (13c) cancella il cookie di sessione e rimanda a `redirectTo`. */
export type LeaveResult = { clearSession: true; redirectTo: typeof MEMBER_EXIT_REDIRECT | typeof MEMBER_EXIT_KEPT_REDIRECT };

export const lockOrganizationOwners = repo.lockOrganizationOwners;

/** L'unica regola "almeno un owner attivo" per uscita, cambio di ruolo e disattivazione. Chiamarla dopo il lock. */
export async function assertAtLeastOneActiveOwner(
  tx: PlatformDbClient | TxClient,
  organizationId: string,
  exceptUserId: string,
): Promise<void> {
  if ((await repo.countActiveOwnersExcept(tx, organizationId, exceptUserId)) === 0) {
    throw new ConflictError("L'azienda deve avere almeno un owner attivo");
  }
}

function requireSession(actor: AuthUser): void {
  if (actor.via !== "ui") throw new PermissionDeniedError("L'uscita dall'azienda si chiede solo dall'app, non con un token");
}

async function whyBlocked(tx: PlatformDbClient, userId: string, organizationId: string): Promise<ExitBlocker[]> {
  const member = await repo.loadMember(tx, userId, organizationId);
  if (!member) throw new NotFoundError("Non fai parte di questa azienda");
  const out: ExitBlocker[] = [];
  if (member.user.isServiceAccount) out.push("service_account");
  if (await repo.isPlatformAdmin(tx, userId)) out.push("platform_admin");
  if (member.role === "owner" && (await repo.countActiveOwnersExcept(tx, organizationId, userId)) === 0) out.push("last_owner");
  return out;
}

const BLOCK_TEXT: Record<ExitBlocker, string> = {
  last_owner: "Sei l'ultimo owner attivo: nomina un altro owner prima di uscire",
  platform_admin: "Un amministratore della piattaforma non esce da un'azienda",
  service_account: "Un account macchina non esce da un'azienda",
};

export async function getMemberExitSummary(actor: AuthUser): Promise<{
  blockers: ExitBlocker[];
  /** Ha un'altra azienda: uscendo l'account resta. */
  hasOtherMembership: boolean;
  counts: { personalRecords: number; privateNotes: number; personalEmails: number; draftQuotesAsIssuer: number; assignedTasks: number };
}> {
  const organizationId = await currentOrganizationId();
  const blockers = await repo.inTransaction((tx) => whyBlocked(tx, actor.id, organizationId));
  const n = (key: string, table = key) => repo.countByWhere(table, MEMBER_EXIT_RULES[key]!.where!, actor.id, organizationId);
  const personal = await Promise.all(["PersonalClient", "PersonalInvoice", "PersonalTaxPayment", "MoneyAccount"].map((k) => n(k)));
  return {
    blockers,
    hasOtherMembership: await repo.hasOtherMembership(actor.id, organizationId),
    counts: {
      personalRecords: personal.reduce((a, b) => a + b, 0),
      privateNotes: await n("Note"),
      personalEmails: await n("Communication"),
      draftQuotesAsIssuer: await repo.countDraftQuotes(actor.id, organizationId),
      assignedTasks: await repo.countAssignedTasks(actor.id, organizationId),
    },
  };
}

export async function leaveOrganization(
  actor: AuthUser,
  input: { confirmEmail: unknown; password?: unknown; code?: unknown; exportConfirmed: boolean; skipExport: boolean },
  hooks: MemberExitHooks = {},
): Promise<LeaveResult> {
  requireSession(actor);
  const organizationId = await currentOrganizationId();
  if (!input.exportConfirmed && !input.skipExport) {
    throw new ValidationError("Scarica i tuoi dati oppure scegli di uscire senza scaricarli");
  }
  const email = await repo.userEmail(actor.id);
  if (!email) throw new PermissionDeniedError("Account non trovato");
  if (typeof input.confirmEmail !== "string" || normalizeEmail(input.confirmEmail) !== normalizeEmail(email)) {
    throw new ValidationError("L'email scritta non corrisponde a quella dell'account");
  }
  // Rifiuti noti prima della conferma: non si spendono tentativi ne' codici. Si ricontrollano dentro la transazione.
  const early = await repo.inTransaction(async (tx) => {
    if (await repo.deletionStartedAt(tx, organizationId)) return "La cancellazione dell'azienda e' in corso";
    const blockers = await whyBlocked(tx, actor.id, organizationId);
    return blockers.length > 0 ? BLOCK_TEXT[blockers[0]!] : null;
  });
  if (early) throw new ConflictError(early);
  await (hooks.confirm ?? confirmSensitiveAction)(actor, { password: input.password, code: input.code });

  const exitNow = hooks.now ?? new Date();
  const mails: MailMessage[] = [];
  let ownersToNotify: string[] = [];
  let accountErased = true;
  await repo.inTransaction(async (tx) => {
    mails.length = 0;
    // Ordine dei lock, sempre lo stesso: prima l'email, poi gli owner dell'azienda.
    await repo.lockEmail(tx, normalizeEmail(email));
    await repo.lockOrganizationOwners(tx, organizationId);
    const started = await repo.deletionStartedAt(tx, organizationId);
    if (started) throw new ConflictError("La cancellazione dell'azienda e' in corso");
    const blockers = await whyBlocked(tx, actor.id, organizationId);
    if (blockers.length > 0) throw new ConflictError(BLOCK_TEXT[blockers[0]!]);

    // Letti prima dell'applicazione: dopo, nome e task non ci sono piu'.
    const member = await repo.loadMember(tx, actor.id, organizationId);
    const memberName = (await tx.user.findUnique({ where: { id: actor.id }, select: { name: true } }))?.name ?? "Un membro";
    const assignedTasks = await repo.countAssignedTasks(actor.id, organizationId, tx);
    const draftQuotes = await repo.countDraftQuotes(actor.id, organizationId, tx);
    const owners = await repo.remainingOwners(tx, organizationId, actor.id);
    const organizationName = (await tx.organization.findUnique({ where: { id: organizationId }, select: { name: true } }))?.name ?? "l'azienda";

    ownersToNotify = owners.map((o) => o.user.id);
    // Le chiavi dei file (allegati, firma) tornano in storageKeys; i CollabDoc delle note cancellate li toglie il registro.
    const result = await applyMemberExit(tx, { userId: actor.id, organizationId, now: exitNow });
    const revokedInvitations = result.revokedInvitations;
    accountErased = result.anonymized;
    await tx.auditLog.create({
      data: {
        organizationId,
        userId: actor.id,
        action: "organization.member_left",
        entityType: "User",
        entityId: actor.id,
        after: { role: member?.role ?? null },
        channel: "ui",
      },
    });
    await recordPlatformAudit(
      {
        actor: null,
        action: result.anonymized ? "account.erased" : "member.left",
        organizationId,
        entityType: "User",
        entityId: actor.id,
        after: { counts: result.counts, revokedInvitations, storageKeys: result.storageKeys.length },
      },
      tx,
    );
    // Avviso in app agli owner: senza il nome (resta nel dato salvato). Il nome e i conteggi viaggiano solo per email.
    if (owners.length > 0) {
      await tx.notification.createMany({
        data: owners.map((o) => ({
          organizationId,
          userId: o.user.id,
          type: "member_left" as const,
          actorId: null,
          title: "Un membro ha lasciato l'azienda",
          snippet: null,
          url: "/dashboard/utenti",
          entityType: "Organization",
          entityId: organizationId,
        })),
      });
    }
    for (const o of owners) {
      mails.push({ kind: "deletion", to: o.user.email, ...renderDeletion({ kind: "member_left_owner", memberName, assignedTasks, draftQuotes, accountErased: result.anonymized, name: o.user.name, organizationName }) });
    }
    mails.push({ kind: "deletion", to: email, ...renderDeletion({ kind: "member_left_self", accountErased: result.anonymized, name: memberName, organizationName }) });
  });

  // Dopo il commit: l'evento del registro va subito nel bucket (best effort, il cron ritenta).
  // Tetto di pochi secondi: con il bucket appeso la richiesta non aspetta i timeout dell'SDK (il cron ritenta).
  await Promise.race([flushErasureEventsAt(exitNow), new Promise((r) => setTimeout(r, 3000))]);

  // Dopo il commit: le email sono best effort e non cambiano l'esito.
  const send = hooks.sendMail ?? enqueueMail;
  for (const m of mails) {
    try {
      send(m);
    } catch (error) {
      console.error("[member-exit] email non accodata:", error instanceof Error ? error.message : error);
    }
  }
  for (const o of ownersToNotify) {
    try {
      await publishTopic(userTopic(o));
    } catch (error) {
      console.error("[member-exit] aggiornamento della campanella non riuscito:", error instanceof Error ? error.message : error);
    }
  }
  return { clearSession: true, redirectTo: accountErased ? MEMBER_EXIT_REDIRECT : MEMBER_EXIT_KEPT_REDIRECT };
}
