import { Prisma } from "@/generated/prisma/client";
import { hasFeature } from "@/lib/edition";
import { transaction, type DbClient } from "@/lib/db";
import { ConflictError } from "@/lib/errors";
import { currentOrganizationId } from "@/lib/organization-context";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { auditActor, recordAudit } from "@/modules/audit/audit.service";
import { enqueueMail } from "@/modules/mailer/mail-queue";
import { findOrganizationName, findOwnerRecipients } from "@/modules/mailer/mail-recipients";
import { renderSupportAccess } from "@/modules/mailer/templates";
import { canManageSupportAccess, canViewSupportAccess } from "./support.permissions";
import * as repo from "./support.repository";
import { SUPPORT_ACCESS_MS } from "./support.schema";

export { SUPPORT_ACCESS_HOURS } from "./support.schema";
export { findActiveGrant } from "./support.platform.repository";
export type { GrantRow } from "./support.repository";

export type SupportGrantView = {
  id: string;
  grantedAt: Date;
  expiresAt: Date;
  grantedByName: string;
  lastEntryAt: Date | null;
};

export type SupportEntryView = { id: string; at: Date };

const LIVE_GRANT_INDEX = "SupportAccessGrant_live_per_org";

async function viewOf(row: repo.GrantRow): Promise<SupportGrantView> {
  const names = await repo.namesByUserId([row.grantedById]);
  return {
    id: row.id,
    grantedAt: row.grantedAt,
    expiresAt: row.expiresAt,
    grantedByName: names.get(row.grantedById) ?? "",
    lastEntryAt: row.lastEntryAt,
  };
}

function assertAvailable(): void {
  if (!hasFeature("supportAccess")) throw new ConflictError("L'accesso del supporto non esiste in questa edizione");
}

const DISABLED_MESSAGE = "L'accesso del supporto non è attivo per questa azienda";

/** L'interruttore e' della piattaforma: spento, l'owner non puo' dare un consenso nemmeno chiamando l'azione a mano. */
async function assertEnabled(db?: DbClient): Promise<void> {
  if (!(await repo.isSupportEnabled(db))) throw new ConflictError(DISABLED_MESSAGE);
}

/** Per le Impostazioni: la scheda compare solo con l'interruttore acceso. */
export async function isSupportAccessEnabled(): Promise<boolean> {
  return hasFeature("supportAccess") && (await repo.isSupportEnabled());
}

/**
 * Avvisa tutti gli owner attivi, chi ha agito compreso. Dopo il commit, dalla coda: non aspetta l'SMTP
 * e non fa mai fallire l'azione. Il testo e' fisso e non porta link a dati.
 */
export async function mailOwners(
  organizationId: string,
  kind: "granted" | "revoked" | "entered",
  byName: string,
  expiresAt: Date,
  reason?: string,
): Promise<void> {
  try {
    const [recipients, organizationName] = await Promise.all([findOwnerRecipients(organizationId), findOrganizationName(organizationId)]);
    for (const r of recipients) {
      const rendered = renderSupportAccess({ name: r.name, organizationName: organizationName ?? "la tua azienda", kind, byName, expiresAt, reason });
      enqueueMail({ kind: "support_access", to: r.email, ...rendered });
    }
  } catch (error) {
    console.error("[support] email non preparata:", error instanceof Error ? error.name : "errore");
  }
}

/**
 * Attiva il consenso per 72 ore. Un solo consenso vivo alla volta: se ce n'e' uno, lo revoca e ne
 * crea uno nuovo (la scadenza di una riga gia' scritta non si cambia mai). Da sola non da accesso.
 */
export async function grantSupportAccess(actor: AuthUser): Promise<SupportGrantView> {
  assertAvailable();
  requirePermission(canManageSupportAccess(actor), "Solo l'owner può attivare l'accesso del supporto");
  const organizationId = await currentOrganizationId();
  const grantedAt = new Date();
  const expiresAt = new Date(grantedAt.getTime() + SUPPORT_ACCESS_MS);
  // L'azienda bloccata e' rifiutata da `transaction()`, prima di ogni scrittura.
  // L'indice unico parziale lascia una sola riga viva per azienda: se due concessioni corrono insieme,
  // la seconda a scrivere trova l'altra gia' viva (P2002) e risponde "gia' attivo".
  const row = await transaction(async (tx) => {
    await assertEnabled(tx);
    await repo.revokeActive(actor.id, grantedAt, tx, { includeExpired: true });
    const created = await repo.create({ grantedById: actor.id, grantedAt, expiresAt }, tx);
    await recordAudit(
      {
        ...auditActor(actor),
        action: "support.access_granted",
        entityType: "SupportAccessGrant",
        entityId: created.id,
        after: { expiresAt: expiresAt.toISOString() },
      },
      tx,
    );
    return created;
  }).catch((error: unknown) => {
    // Solo l'indice del consenso vivo: con l'adapter il nome sta nel messaggio del driver dentro `meta`.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002" &&
      JSON.stringify(error.meta ?? {}).includes(LIVE_GRANT_INDEX)
    ) {
      throw new ConflictError("L'accesso del supporto è già attivo");
    }
    throw error;
  });
  const view = await viewOf(row);
  await mailOwners(organizationId, "granted", view.grantedByName || "un owner", expiresAt);
  return view;
}

/** Revoca il consenso vivo; vale subito. Se non ce n'e' (mai dato, scaduto, gia' revocato) non fa niente. */
export async function revokeSupportAccess(actor: AuthUser): Promise<void> {
  assertAvailable();
  requirePermission(canManageSupportAccess(actor), "Solo l'owner può revocare l'accesso del supporto");
  const organizationId = await currentOrganizationId();
  const now = new Date();
  const before = await repo.findActive(now);
  if (!before) return;
  const revoked = await transaction(async (tx) => {
    const count = await repo.revokeActive(actor.id, now, tx);
    if (count === 0) return false;
    await recordAudit(
      { ...auditActor(actor), action: "support.access_revoked", entityType: "SupportAccessGrant", entityId: before.id },
      tx,
    );
    return true;
  });
  if (!revoked) return;
  const names = await repo.namesByUserId([actor.id]);
  await mailOwners(organizationId, "revoked", names.get(actor.id) ?? "un owner", before.expiresAt);
}

/** Il consenso vivo dell'azienda, o null. Owner e admin. */
export async function getSupportAccess(actor: AuthUser): Promise<SupportGrantView | null> {
  requirePermission(canViewSupportAccess(actor), "Non hai i permessi per vedere l'accesso del supporto");
  const row = await repo.findActive(new Date());
  return row ? viewOf(row) : null;
}

/** Gli ultimi ingressi del supporto (righe `support.session_started` del registro). Owner e admin. */
export async function listSupportEntries(actor: AuthUser, limit = 20): Promise<SupportEntryView[]> {
  requirePermission(canViewSupportAccess(actor), "Non hai i permessi per vedere gli ingressi del supporto");
  return (await repo.listEntries(limit)).map((r) => ({ id: r.id, at: r.createdAt }));
}
