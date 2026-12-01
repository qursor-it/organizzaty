import { Prisma, type ModuleAccessLevel, type Role } from "@/generated/prisma/client";
import { generateToken, hashToken } from "@/lib/auth/token-hash";
import { transaction } from "@/lib/db";
import { ConflictError, NotFoundError, PermissionDeniedError, RateLimitedError } from "@/lib/errors";
import { currentOrganizationId } from "@/lib/organization-context";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { isEmailRegistered } from "@/lib/platform/email-registered";
import { rateLimit } from "@/lib/rate-limit";
import { auditActor, recordAudit } from "@/modules/audit/audit.service";
import { isMailConfigured, sendMail } from "@/modules/mailer/mailer.service";
import { appUrl, renderInvitation } from "@/modules/mailer/templates";
import { assertUserSeatAvailable } from "@/modules/subscriptions/subscription.users";
import { EMAIL_PROBE_VAGUE_MESSAGE, noteEmailProbe } from "@/modules/users/user.platform";
import { canGrantModuleAccess, canGrantRole, canManageInvitations } from "./invitation.permissions";
import * as repo from "./invitation.repository";
import { createInvitationSchema, invitationIdSchema } from "./invitation.schema";

/** Scadenza dell'invito (scelta 4 del piano di B4). */
export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;
const ACTOR_LIMIT = 20;
const ACTOR_WINDOW_MS = 60 * 60 * 1000;
const ORG_LIMIT = 100;
/** Prove nate dalla registrazione aperta, finche' l'abbonamento e' `trial`: nessuno ha ancora pagato. */
const OPEN_SIGNUP_TRIAL_ORG_LIMIT = 10;
const TARGET_LIMIT = 3;

export type InvitationStatusView = "pending" | "accepted" | "revoked" | "expired";

export type InvitationView = {
  id: string;
  email: string;
  name: string;
  role: Role;
  moduleAccess: { module: string; level: ModuleAccessLevel }[];
  status: InvitationStatusView;
  expiresAt: Date;
  emailSentAt: Date | null;
  emailError: string | null;
  invitedByName: string;
};

/**
 * Il link torna solo se l'app non puo' mandare l'email (`!isMailConfigured()`), e solo alla
 * creazione e al rinvio: l'elenco non lo porta mai (il database non ha il token in chiaro).
 */
export type InvitationResult = { invitation: InvitationView; link: string | null };

export class EmailAlreadyRegisteredError extends ConflictError {
  constructor() {
    super(
      "Questa email ha già un account su Organizzaty. Non può essere invitata in un'altra azienda: chiedi alla persona di usare un altro indirizzo.",
    );
  }
}

const NOT_FOUND = "Invito non trovato";
const NO_MAIL_CONFIG = "Invio email non configurato";

function statusOf(row: repo.InvitationRow, now: Date): InvitationStatusView {
  if (row.status === "pending" && row.expiresAt.getTime() <= now.getTime()) return "expired";
  return row.status;
}

function toView(row: repo.InvitationRow, names: Map<string, string>, now = new Date()): InvitationView {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    moduleAccess: row.moduleAccess,
    status: statusOf(row, now),
    expiresAt: row.expiresAt,
    emailSentAt: row.emailSentAt,
    emailError: row.emailError,
    invitedByName: names.get(row.invitedById) ?? "",
  };
}

async function viewOf(row: repo.InvitationRow): Promise<InvitationView> {
  return toView(row, await repo.namesByUserId([row.invitedById]));
}

function inviteUrl(token: string): string | null {
  return appUrl(`/invito/${token}`);
}

/** Senza `APP_URL` il link non si puo' costruire: meglio dirlo prima, che creare un invito che nessuno puo' aprire. */
function requireLinkBase(): void {
  if (appUrl("/invito/x") === null) {
    throw new ConflictError(
      "Non è possibile creare il link dell'invito: l'indirizzo dell'app (APP_URL) non è impostato sul server. Avvisa chi gestisce l'installazione.",
    );
  }
}

/**
 * Tre limiti, in ordine: chi invita (20 all'ora), l'azienda (100 al giorno, 10 per le prove nate dalla
 * registrazione aperta; la chiave e' la stessa, cambia solo il massimo), l'indirizzo invitato
 * (3 al giorno per azienda, contro chi riempie di inviti la stessa casella). Il primo superato ferma tutto.
 */
async function consumeLimits(actor: AuthUser, organizationId: string, email: string): Promise<void> {
  const orgLimit = (await repo.isOpenSignupTrial(organizationId)) ? OPEN_SIGNUP_TRIAL_ORG_LIMIT : ORG_LIMIT;
  const checks: [string, number, number][] = [
    [`invite:actor:${actor.id}`, ACTOR_LIMIT, ACTOR_WINDOW_MS],
    [`invite:org:${organizationId}`, orgLimit, DAY_MS],
    // Per azienda: un'altra azienda che invita lo stesso indirizzo non ha il limite di questa.
    [`invite:target:${organizationId}:${email}`, TARGET_LIMIT, DAY_MS],
  ];
  for (const [key, limit, windowMs] of checks) {
    const result = await rateLimit(key, limit, windowMs);
    if (!result.ok) {
      throw new RateLimitedError("Troppi inviti in poco tempo: riprova più tardi.", result.retryAfterMs);
    }
  }
}

function assertCanGrant(actor: AuthUser, role: Role, grants: { module: string; level: string }[]): void {
  requirePermission(canGrantRole(actor, role), "Solo l'owner può invitare con un ruolo diverso da member");
  requirePermission(canGrantModuleAccess(actor, grants), "Solo l'owner può dare permessi per modulo");
  // Come `updateModuleAccess`: la gestione degli utenti non si assegna mai da una griglia.
  if (grants.some((g) => g.module === "users" && g.level === "manage")) {
    throw new PermissionDeniedError('Il livello "gestione" sul modulo Utenti non è mai assegnabile');
  }
}

/** Controlli comuni a invio e rinvio: nessun account con questa email e un posto libero. */
async function assertCanInvite(organizationId: string, actorId: string, email: string): Promise<void> {
  if (await isEmailRegistered(email)) {
    // M5: il messaggio chiaro vale 5 volte al giorno per azienda, poi diventa vago.
    const { detail } = await noteEmailProbe(organizationId, actorId);
    throw detail ? new EmailAlreadyRegisteredError() : new ConflictError(EMAIL_PROBE_VAGUE_MESSAGE);
  }
  await assertUserSeatAvailable(organizationId);
}

/**
 * Spedisce l'email. L'esito (consegna o motivo breve) si annota sull'invito ma non cambia mai
 * l'esito di chi chiama: l'invito esiste comunque e "Rinvia" ripete l'invio. Il token non finisce
 * in nessun log ne' in `emailError`.
 */
async function deliver(
  row: repo.InvitationRow,
  token: string,
  organizationId: string,
  inviterId: string,
): Promise<repo.InvitationRow> {
  let outcome: { emailSentAt: Date | null; emailError: string | null };
  try {
    const url = inviteUrl(token);
    if (!url) {
      outcome = { emailSentAt: null, emailError: "APP_URL non impostata" };
    } else {
      const [names, organizationName] = await Promise.all([
        repo.namesByUserId([inviterId]),
        repo.organizationName(organizationId),
      ]);
      const mail = renderInvitation({
        inviterName: names.get(inviterId) ?? "Un collega",
        organizationName,
        inviteeName: row.name,
        url,
        expiresInDays: INVITATION_TTL_MS / DAY_MS,
      });
      const result = await sendMail({ kind: "invitation", to: row.email, ...mail });
      if (result.status === "sent") outcome = { emailSentAt: new Date(), emailError: null };
      else if (result.status === "failed") outcome = { emailSentAt: null, emailError: result.reason };
      else outcome = { emailSentAt: null, emailError: NO_MAIL_CONFIG };
    }
  } catch (error) {
    console.error("[invitation] invio non completato:", error instanceof Error ? error.name : "errore");
    outcome = { emailSentAt: null, emailError: "errore sconosciuto" };
  }
  try {
    await repo.recordEmailOutcome(row.id, outcome);
  } catch (error) {
    console.error("[invitation] esito dell'invio non annotato:", error instanceof Error ? error.name : "errore");
  }
  return { ...row, ...outcome };
}

/**
 * L'indice unico parziale `Invitation_pending_per_email` ferma due richieste insieme per la stessa
 * email: la seconda perde la corsa e riceve un messaggio chiaro invece di un errore del database.
 */
async function ifNotAlreadyPending<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ConflictError("Esiste già un invito in attesa per questa email: riprova tra un momento o usa Rinvia.");
    }
    throw error;
  }
}

export async function createInvitation(actor: AuthUser, input: unknown): Promise<InvitationResult> {
  requirePermission(canManageInvitations(actor), "Non hai i permessi per invitare utenti");
  const data = createInvitationSchema.parse(input);
  assertCanGrant(actor, data.role, data.moduleAccess);
  requireLinkBase();

  const organizationId = await currentOrganizationId();
  await consumeLimits(actor, organizationId, data.email);
  await assertCanInvite(organizationId, actor.id, data.email);

  const token = generateToken();
  const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
  // L'azienda bloccata e' rifiutata da `transaction()` (OrganizationLockedError), prima di ogni scrittura.
  const created = await ifNotAlreadyPending(() => transaction(async (tx) => {
    await repo.revokePendingForEmail(data.email, tx);
    const row = await repo.create(
      {
        email: data.email,
        name: data.name,
        role: data.role,
        moduleAccess: data.moduleAccess,
        tokenHash: hashToken(token),
        expiresAt,
        invitedById: actor.id,
      },
      tx,
    );
    await recordAudit(
      {
        ...auditActor(actor),
        action: "invitation.sent",
        entityType: "Invitation",
        entityId: row.id,
        after: { email: row.email, role: row.role },
      },
      tx,
    );
    return row;
  }));

  const delivered = await deliver(created, token, organizationId, actor.id);
  return { invitation: await viewOf(delivered), link: isMailConfigured() ? null : inviteUrl(token) };
}

export async function resendInvitation(actor: AuthUser, invitationId: string): Promise<InvitationResult> {
  requirePermission(canManageInvitations(actor), "Non hai i permessi per gestire gli inviti");
  const id = invitationIdSchema.parse(invitationId);
  const current = await repo.findById(id);
  if (!current) throw new NotFoundError(NOT_FOUND);
  if (current.status === "accepted") throw new ConflictError("L'invito è già stato accettato");
  if (current.status === "revoked") throw new ConflictError("L'invito è stato revocato: creane uno nuovo");
  // Senza SMTP chi rinvia vede il link, e chi ha il link di un invito da owner diventa owner: stessa regola di chi crea.
  assertCanGrant(actor, current.role, current.moduleAccess);
  requireLinkBase();

  const organizationId = await currentOrganizationId();
  await consumeLimits(actor, organizationId, current.email);
  await assertCanInvite(organizationId, actor.id, current.email);

  const token = generateToken();
  const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
  await transaction(async (tx) => {
    if (!(await repo.replaceToken(id, { tokenHash: hashToken(token), expiresAt, invitedById: actor.id }, tx))) {
      throw new ConflictError("L'invito non è più in attesa");
    }
    await recordAudit(
      {
        ...auditActor(actor),
        action: "invitation.resent",
        entityType: "Invitation",
        entityId: id,
        before: { invitedById: current.invitedById },
        after: { email: current.email, role: current.role, invitedById: actor.id },
      },
      tx,
    );
  });

  const renewed = await deliver({ ...current, invitedById: actor.id, expiresAt, emailSentAt: null, emailError: null }, token, organizationId, actor.id);
  return { invitation: await viewOf(renewed), link: isMailConfigured() ? null : inviteUrl(token) };
}

export async function revokeInvitation(actor: AuthUser, invitationId: string): Promise<void> {
  requirePermission(canManageInvitations(actor), "Non hai i permessi per gestire gli inviti");
  const id = invitationIdSchema.parse(invitationId);
  const current = await repo.findById(id);
  if (!current) throw new NotFoundError(NOT_FOUND);
  if (current.status === "accepted") throw new ConflictError("L'invito è già stato accettato");
  if (current.status === "revoked") throw new ConflictError("L'invito è già stato revocato");

  await transaction(async (tx) => {
    if (!(await repo.markRevoked(id, tx))) throw new ConflictError("L'invito non è più in attesa");
    await recordAudit(
      {
        ...auditActor(actor),
        action: "invitation.revoked",
        entityType: "Invitation",
        entityId: id,
        before: { email: current.email, role: current.role, status: "pending" },
        after: { status: "revoked" },
      },
      tx,
    );
  });
}

/** Gli inviti dell'azienda, i piu' recenti per primi. Senza link: il link si vede solo alla creazione e al rinvio. */
export async function listInvitations(actor: AuthUser): Promise<InvitationView[]> {
  requirePermission(canManageInvitations(actor), "Non hai i permessi per vedere gli inviti");
  const rows = await repo.list();
  const names = await repo.namesByUserId([...new Set(rows.map((r) => r.invitedById))]);
  const now = new Date();
  return rows.map((r) => toView(r, names, now));
}
