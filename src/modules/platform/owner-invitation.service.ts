import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { generateToken, hashToken } from "@/lib/auth/token-hash";
import { ConflictError, NotFoundError, RateLimitedError } from "@/lib/errors";
import { emailField } from "@/lib/email";
import { withOrganization } from "@/lib/organization-context";
import { asPlatform, type PlatformAdminActor } from "@/lib/platform/as-platform";
import { rateLimit } from "@/lib/rate-limit";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { deliverPlatformInvitation, platformInviteUrl } from "@/modules/invitations/invitation.platform";
import { EmailAlreadyRegisteredError, INVITATION_TTL_MS } from "@/modules/invitations/invitation.service";
import { recordPlatformAudit } from "@/modules/platform/platform-audit";
import * as repo from "./organization-create.repository";

/**
 * Invito dell'owner dalla scheda dell'azienda (B5a): rinvio, revoca e nuovo owner per un'azienda
 * che ne e' senza. Stesso schema delle azioni del pannello: transazione su `platformDb` con la riga
 * di `PlatformAuditLog` dentro, email e registro del cliente dopo il commit.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_REASON = 10;
const reasonSchema = z.string().trim().min(MIN_REASON, `Il motivo deve avere almeno ${MIN_REASON} caratteri`).max(500);
const nameSchema = z.string().trim().min(1, "Nome del nuovo owner richiesto").max(120);

export interface OwnerInvitationView extends repo.OwnerInvitationRow {
  expired: boolean;
}

export interface OwnerInvitationPanel {
  invitations: OwnerInvitationView[];
  hasActiveOwner: boolean;
}

export type OwnerInvitationDelivery = { link: string | null; emailSent: boolean };

async function consumeLimits(admin: PlatformAdminActor, email?: string): Promise<void> {
  const checks: [string, number, number][] = [[`platform:action:${admin.id}`, 60, 60_000]];
  if (email) checks.push([`invite:platform-target:${email}`, 3, DAY_MS]);
  for (const [key, limit, windowMs] of checks) {
    const result = await rateLimit(key, limit, windowMs);
    if (!result.ok) throw new RateLimitedError("Troppe richieste: riprova piu' tardi.", result.retryAfterMs);
  }
}

function requireLinkBase(): void {
  if (platformInviteUrl("x") === null) {
    throw new ConflictError("Non e' possibile creare il link dell'invito: l'indirizzo dell'app (APP_URL) non e' impostato sul server.");
  }
}

/** Cosa mostrare nel riquadro; `null` se non c'e' niente da gestire. */
export async function getOwnerInvitationPanel(
  admin: PlatformAdminActor,
  organizationId: string,
  now: Date = new Date(),
): Promise<OwnerInvitationPanel | null> {
  return asPlatform(admin, () =>
    repo.inTransaction(async (tx) => {
      const [rows, owner] = await Promise.all([
        repo.listPendingPlatformInvitations(tx, organizationId),
        repo.hasActiveOwner(tx, organizationId),
      ]);
      if (rows.length === 0 && owner) return null;
      return {
        invitations: rows.map((r) => ({ ...r, expired: r.expiresAt.getTime() <= now.getTime() })),
        hasActiveOwner: owner,
      };
    }),
  );
}

/** Token nuovo e scadenza nuova sulla stessa riga; `invitedById` passa all'amministratore che rinvia. */
export async function resendOwnerInvitation(
  admin: PlatformAdminActor,
  organizationId: string,
  invitationId: string,
  now: Date = new Date(),
): Promise<OwnerInvitationDelivery> {
  requireLinkBase();
  const token = generateToken();
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);
  const found = await asPlatform(admin, () =>
    repo.inTransaction(async (tx) => {
      const current = await repo.findPlatformInvitation(tx, organizationId, invitationId);
      if (!current) throw new NotFoundError("Invito non trovato");
      return current;
    }),
  );
  await consumeLimits(admin, found.email);

  const organizationName = await asPlatform(admin, () =>
    repo.inTransaction(async (tx) => {
      await repo.lockEmail(tx, found.email);
      const current = await repo.findPlatformInvitation(tx, organizationId, invitationId);
      if (!current) throw new NotFoundError("Invito non trovato");
      if (current.status !== "pending") throw new ConflictError("L'invito non e' piu' in attesa: creane uno nuovo");
      if (await repo.emailHasAccount(tx, current.email)) throw new EmailAlreadyRegisteredError();
      if (!(await repo.replaceInvitationToken(tx, invitationId, { tokenHash: hashToken(token), expiresAt, invitedById: admin.id }))) {
        throw new ConflictError("L'invito non e' piu' in attesa");
      }
      await recordPlatformAudit(
        {
          actor: admin,
          action: "invitation.resent",
          organizationId,
          entityType: "Invitation",
          entityId: invitationId,
          after: { email: current.email, role: "owner" },
        },
        tx,
      );
      return (await repo.findOrganizationName(tx, organizationId)) ?? "";
    }),
  );
  await withOrganization(organizationId, () =>
    writeAuditLog({ userId: null, action: "invitation.resent", entityType: "Invitation", entityId: invitationId, after: { email: found.email, role: "owner" } }),
  );
  return deliverPlatformInvitation({ invitationId, token, organizationName, ownerName: found.name, ownerEmail: found.email });
}

/** Da `pending` a `revoked`; l'indirizzo torna libero. */
export async function revokeOwnerInvitation(
  admin: PlatformAdminActor,
  organizationId: string,
  invitationId: string,
  reason: string,
): Promise<void> {
  const cleanReason = reasonSchema.parse(reason);
  await consumeLimits(admin);
  await asPlatform(admin, () =>
    repo.inTransaction(async (tx) => {
      const current = await repo.findPlatformInvitation(tx, organizationId, invitationId);
      if (!current) throw new NotFoundError("Invito non trovato");
      if (current.status !== "pending") throw new ConflictError("L'invito non e' piu' in attesa");
      if (!(await repo.revokePlatformInvitation(tx, invitationId))) throw new ConflictError("L'invito non e' piu' in attesa");
      await recordPlatformAudit(
        {
          actor: admin,
          action: "invitation.revoked",
          organizationId,
          entityType: "Invitation",
          entityId: invitationId,
          reason: cleanReason,
          before: { email: current.email, status: "pending" },
          after: { status: "revoked" },
        },
        tx,
      );
    }),
  );
  await withOrganization(organizationId, () =>
    writeAuditLog({ userId: null, action: "invitation.revoked", entityType: "Invitation", entityId: invitationId, after: { status: "revoked" } }),
  );
}

/** L'indice unico `Invitation_pending_per_email` fa perdere la corsa a una richiesta gemella: messaggio chiaro invece dell'errore del database. */
async function ifNotAlreadyPending<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ConflictError("Esiste gia' un invito in attesa per questa email: riprova tra un momento.");
    }
    throw error;
  }
}

/** Nuovo invito da owner per un'azienda senza owner attivo; revoca gli altri inviti della piattaforma pendenti di quell'azienda. */
export async function inviteAnotherOwner(
  admin: PlatformAdminActor,
  organizationId: string,
  input: { ownerName: string; ownerEmail: string },
  now: Date = new Date(),
): Promise<OwnerInvitationDelivery> {
  const ownerName = nameSchema.parse(input.ownerName);
  const ownerEmail = emailField("Email del nuovo owner non valida").parse(input.ownerEmail);
  requireLinkBase();
  await consumeLimits(admin, ownerEmail);

  const token = generateToken();
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);
  const created = await ifNotAlreadyPending(() => asPlatform(admin, () =>
    repo.inTransaction(async (tx) => {
      await repo.lockEmail(tx, ownerEmail);
      const organizationName = await repo.findOrganizationName(tx, organizationId);
      if (!organizationName) throw new NotFoundError("Azienda non trovata");
      if (await repo.hasActiveOwner(tx, organizationId)) throw new ConflictError("L'azienda ha gia' un owner attivo");
      if (await repo.emailHasAccount(tx, ownerEmail)) throw new EmailAlreadyRegisteredError();
      const revoked = await repo.revokePendingPlatformInvitations(tx, organizationId);
      // Anche un vecchio invito interno (o scaduto) per la stessa email: l'indice ne ammette uno pendente solo.
      const revokedInternal = await repo.revokePendingForEmailInOrganization(tx, organizationId, ownerEmail);
      if (await repo.hasPendingPlatformInvitation(tx, ownerEmail, now)) {
        throw new ConflictError("C'e' gia' un invito in attesa per questo indirizzo: aspetta che venga accettato o scada.");
      }
      const invitation = await repo.insertOwnerInvitation(tx, {
        organizationId,
        email: ownerEmail,
        name: ownerName,
        tokenHash: hashToken(token),
        expiresAt,
        invitedById: admin.id,
      });
      await recordPlatformAudit(
        {
          actor: admin,
          action: "invitation.issued",
          organizationId,
          entityType: "Invitation",
          entityId: invitation.id,
          before: { revokedInvitations: revoked.length + revokedInternal },
          after: { email: ownerEmail, role: "owner" },
        },
        tx,
      );
      return { invitationId: invitation.id, organizationName };
    }),
  ));
  await withOrganization(organizationId, () =>
    writeAuditLog({ userId: null, action: "invitation.sent", entityType: "Invitation", entityId: created.invitationId, after: { email: ownerEmail, role: "owner" } }),
  );
  return deliverPlatformInvitation({ invitationId: created.invitationId, token, organizationName: created.organizationName, ownerName, ownerEmail });
}
