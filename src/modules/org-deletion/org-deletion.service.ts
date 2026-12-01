import { ConflictError, NotFoundError, PermissionDeniedError, ValidationError } from "@/lib/errors";
import { confirmSensitiveAction } from "@/lib/auth/recent-auth";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { currentOrganizationId } from "@/lib/organization-context";
import { isOwner, type AuthUser } from "@/lib/permissions";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";
import { auditActor } from "@/modules/audit/audit.service";
import { recordPlatformAudit } from "@/modules/platform/platform-audit";
import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { deletionNoticesReady } from "./org-deletion.notices";
import { notifyDeletionCancelled, notifyDeletionRequested } from "./org-deletion.notify";
import * as repo from "./org-deletion.repository";

/**
 * Richiesta e annullo della cancellazione di un'azienda (C2, 6a). Tutto su `platformDb`: con l'azienda in `deleting`
 * la guardia di blocco chiude le scritture del client app, e l'annullo deve passare comunque.
 */

const DAY_MS = 24 * 3600 * 1000;
const PLATFORM_OFF = "Accendi l'esecuzione delle cancellazioni prima di avviarne una";

/** Agganci per le email (6c, di default quelle di `org-deletion.notify`) e per i test. */
export interface DeletionHooks {
  confirm?: typeof confirmSensitiveAction;
  onRequested?: (e: { organizationId: string; scheduledFor: Date; origin: "owner" | "platform" }) => Promise<void>;
  onCancelled?: (e: { organizationId: string; origin: "owner" | "platform" }) => Promise<void>;
  now?: Date;
}

function requireOwnerSession(actor: AuthUser): void {
  if (actor.via !== "ui") throw new PermissionDeniedError("La cancellazione dell'azienda si chiede solo dall'app, non con un token");
  if (!actor.isActive || !isOwner(actor)) throw new PermissionDeniedError("Solo l'owner puo' cancellare l'azienda");
}

function refuseDefault(organizationId: string): void {
  if (organizationId === DEFAULT_ORGANIZATION_ID) throw new ConflictError("L'azienda di default non si cancella");
}

async function requireNameMatch(organizationId: string, confirmName: unknown): Promise<void> {
  const name = await repo.getOrganizationName(organizationId);
  if (name === null) throw new NotFoundError("Azienda non trovata");
  if (typeof confirmName !== "string" || confirmName.trim() !== name.trim()) {
    throw new ValidationError("Il nome scritto non corrisponde a quello dell'azienda");
  }
}

const REFUSALS = {
  no_subscription: "L'azienda non ha un abbonamento",
  already_deleting: "L'azienda e' gia' in cancellazione",
  status_not_allowed: "L'azienda e' sospesa: la cancellazione la avvia la piattaforma",
  changed: "L'azienda e' cambiata nel frattempo: riprova",
} as const;

async function start(p: {
  organizationId: string;
  origin: "owner" | "platform";
  requestedById: string;
  actorUserId: string | null;
  admin: PlatformAdminActor | null;
  channel: string | null;
  reason?: string;
  graceDays: number;
  scheduledFor: (graceDays: number, now: Date) => Date;
  hooks: DeletionHooks;
}): Promise<{ scheduledFor: Date }> {
  const now = p.hooks.now ?? new Date();
  const scheduledFor = p.scheduledFor(p.graceDays, now);
  const result = await repo.inTransaction(async (tx) => {
    const w = await repo.writeRequest(tx, {
      organizationId: p.organizationId,
      origin: p.origin,
      requestedById: p.requestedById,
      now,
      scheduledFor,
      allowSuspended: p.origin === "platform",
    });
    if (!w.ok) return w;
    // Registro di piattaforma: id, conteggi, data. L'owner non lascia ne' email ne' nome (attore null).
    await recordPlatformAudit(
      {
        actor: p.admin,
        // La richiesta dell'owner resta deletion_requested; l'avvio dalla piattaforma ha il suo nome.
        action: p.origin === "platform" ? "organization.deletion_started" : "organization.deletion_requested",
        organizationId: p.organizationId,
        entityType: "OrganizationDeletion",
        entityId: p.organizationId,
        ...(p.reason ? { reason: p.reason } : {}),
        after: { origin: p.origin, scheduledFor, revokedSupportGrants: w.revokedGrants },
      },
      tx,
    );
    // Registro del cliente nella stessa transazione, cosi' richiesta e tracce sono atomiche; `organizationId` esplicito
    // perche' su `platformDb` non c'e' l'estensione che lo mette.
    await tx.auditLog.create({
      data: {
        organizationId: p.organizationId,
        userId: p.actorUserId,
        channel: p.channel,
        action: "organization.deletion_requested",
        entityType: "Organization",
        entityId: p.organizationId,
        after: { origin: p.origin, scheduledFor: scheduledFor.toISOString() },
      },
    });
    return w;
  });
  if (!result.ok) throw new ConflictError(REFUSALS[result.reason]);
  invalidateEntitlements(p.organizationId);
  await (p.hooks.onRequested ?? notifyDeletionRequested)({ organizationId: p.organizationId, scheduledFor, origin: p.origin });
  return { scheduledFor };
}

export async function requestOrganizationDeletion(
  actor: AuthUser,
  input: { confirmName: unknown; password?: unknown; code?: unknown },
  hooks: DeletionHooks = {},
): Promise<{ scheduledFor: Date }> {
  requireOwnerSession(actor);
  const organizationId = await currentOrganizationId();
  refuseDefault(organizationId);
  const settings = await repo.getDeletionSettings();
  if (!settings.runEnabled || !deletionNoticesReady()) {
    throw new ConflictError("La cancellazione dell'azienda non e' disponibile al momento");
  }
  await requireNameMatch(organizationId, input.confirmName);
  // Prima della conferma: un codice non si consuma per una richiesta che verra' rifiutata (la transazione ricontrolla).
  const status = await repo.getSubscriptionStatus(organizationId);
  if (status === "deleting") throw new ConflictError(REFUSALS.already_deleting);
  if (status === "suspended") throw new ConflictError(REFUSALS.status_not_allowed);
  await (hooks.confirm ?? confirmSensitiveAction)(actor, { password: input.password, code: input.code });
  return start({
    organizationId,
    origin: "owner",
    requestedById: actor.id,
    actorUserId: actor.id,
    admin: null,
    channel: auditActor(actor).channel ?? null,
    graceDays: settings.graceDays,
    scheduledFor: (days, now) => new Date(now.getTime() + days * DAY_MS),
    hooks,
  });
}

export async function startOrganizationDeletionByPlatform(
  admin: PlatformAdminActor,
  organizationId: string,
  input: { reason: string; confirmName: string; graceHours?: number },
  hooks: DeletionHooks = {},
): Promise<{ scheduledFor: Date }> {
  refuseDefault(organizationId);
  const reason = (input.reason ?? "").trim();
  if (!reason) throw new ValidationError("Il motivo e' obbligatorio");
  const settings = await repo.getDeletionSettings();
  const maxHours = settings.graceDays * 24;
  if (input.graceHours !== undefined && (!Number.isFinite(input.graceHours) || input.graceHours < 24 || input.graceHours > maxHours)) {
    throw new ValidationError(`Le ore di attesa devono stare tra 24 e ${maxHours}`);
  }
  if (!settings.runEnabled || !deletionNoticesReady()) throw new ConflictError(PLATFORM_OFF);
  await requireNameMatch(organizationId, input.confirmName);
  return start({
    organizationId,
    origin: "platform",
    requestedById: admin.id,
    actorUserId: null,
    admin,
    channel: null,
    reason,
    graceDays: settings.graceDays,
    scheduledFor: (days, now) =>
      new Date(now.getTime() + (input.graceHours !== undefined ? input.graceHours * 3600 * 1000 : days * DAY_MS)),
    hooks,
  });
}

async function cancel(p: {
  organizationId: string;
  origin: "owner" | "platform";
  actorUserId: string | null;
  admin: PlatformAdminActor | null;
  channel: string | null;
  reason?: string;
  hooks: DeletionHooks;
}): Promise<void> {
  const now = p.hooks.now ?? new Date();
  const result = await repo.inTransaction(async (tx) => {
    const w = await repo.writeCancel(tx, p.organizationId, now);
    if (!w.ok) return w;
    await recordPlatformAudit(
      {
        actor: p.admin,
        action: "organization.deletion_cancelled",
        organizationId: p.organizationId,
        entityType: "OrganizationDeletion",
        entityId: p.organizationId,
        ...(p.reason ? { reason: p.reason } : {}),
        after: { origin: p.origin, restoredStatus: w.previousStatus },
      },
      tx,
    );
    await tx.auditLog.create({
      data: {
        organizationId: p.organizationId,
        userId: p.actorUserId,
        channel: p.channel,
        action: "organization.deletion_cancelled",
        entityType: "Organization",
        entityId: p.organizationId,
        after: { origin: p.origin },
      },
    });
    return w;
  });
  if (!result.ok) {
    throw new ConflictError(
      result.reason === "too_late"
        ? "La cancellazione e' gia' iniziata e non si puo' piu' annullare"
        : result.reason === "restore"
          ? "Questa cancellazione e' stata riapplicata dopo un ripristino da backup: l'azienda era gia' stata cancellata e non si puo' annullare"
          : "Non c'e' nessuna cancellazione da annullare",
    );
  }
  invalidateEntitlements(p.organizationId);
  await (p.hooks.onCancelled ?? notifyDeletionCancelled)({ organizationId: p.organizationId, origin: p.origin });
}

export async function cancelOrganizationDeletion(actor: AuthUser, hooks: DeletionHooks = {}): Promise<void> {
  requireOwnerSession(actor);
  const organizationId = await currentOrganizationId();
  refuseDefault(organizationId);
  await cancel({ organizationId, origin: "owner", actorUserId: actor.id, admin: null, channel: auditActor(actor).channel ?? null, hooks });
}

export async function cancelOrganizationDeletionByPlatform(
  admin: PlatformAdminActor,
  organizationId: string,
  reason: string,
  hooks: DeletionHooks = {},
): Promise<void> {
  const trimmed = (reason ?? "").trim();
  if (!trimmed) throw new ValidationError("Il motivo e' obbligatorio");
  await cancel({ organizationId, origin: "platform", actorUserId: null, admin, channel: null, reason: trimmed, hooks });
}
