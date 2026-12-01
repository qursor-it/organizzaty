import { Prisma, type InvitationStatus, type ModuleAccessLevel, type Role } from "@/generated/prisma/client";
import { prisma, type DbClient } from "@/lib/db";
import { normalizeEmail } from "@/lib/email";

/**
 * Accesso DB degli inviti, tutto sul client d'azienda (`prisma`, con la RLS): un'altra azienda
 * non vede ne' tocca questi inviti. L'hash del token si scrive e basta: non lo si legge mai
 * (il token in chiaro non si salva, e la verifica all'accettazione sta in un altro modulo).
 */

export interface ModuleGrant {
  module: string;
  level: ModuleAccessLevel;
}

export interface InvitationRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  moduleAccess: ModuleGrant[];
  status: InvitationStatus;
  expiresAt: Date;
  invitedById: string;
  emailSentAt: Date | null;
  emailError: string | null;
}

const SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  moduleAccess: true,
  status: true,
  expiresAt: true,
  invitedById: true,
  emailSentAt: true,
  emailError: true,
} as const;

type Raw = Prisma.InvitationGetPayload<{ select: typeof SELECT }>;

function toRow(raw: Raw): InvitationRow {
  return { ...raw, moduleAccess: Array.isArray(raw.moduleAccess) ? (raw.moduleAccess as unknown as ModuleGrant[]) : [] };
}

export async function findById(id: string): Promise<InvitationRow | null> {
  const raw = await prisma.invitation.findUnique({ where: { id }, select: SELECT });
  return raw ? toRow(raw) : null;
}

export async function list(): Promise<InvitationRow[]> {
  const rows = await prisma.invitation.findMany({ select: SELECT, orderBy: { createdAt: "desc" } });
  return rows.map(toRow);
}

/** Revoca gli inviti `pending` di questa email: un solo invito vivo per (azienda, email). */
export async function revokePendingForEmail(email: string, db: DbClient = prisma): Promise<number> {
  const { count } = await db.invitation.updateMany({
    where: { email: normalizeEmail(email), status: "pending" },
    data: { status: "revoked" },
  });
  return count;
}

export async function create(
  data: {
    email: string;
    name: string;
    role: Role;
    moduleAccess: ModuleGrant[];
    tokenHash: string;
    expiresAt: Date;
    invitedById: string;
  },
  db: DbClient = prisma,
): Promise<InvitationRow> {
  const raw = await db.invitation.create({
    data: { ...data, email: normalizeEmail(data.email), moduleAccess: data.moduleAccess as unknown as Prisma.InputJsonValue },
    select: SELECT,
  });
  return toRow(raw);
}

/**
 * Rinvio: nuovo hash, nuova scadenza e nuovo autore (chi rinvia) sulla stessa riga, solo se e'
 * ancora `pending`. Il vecchio token smette di valere perche' il suo hash non c'e' piu'. Ritorna
 * false se nel frattempo l'invito e' stato accettato o revocato.
 */
export async function replaceToken(
  id: string,
  data: { tokenHash: string; expiresAt: Date; invitedById: string },
  db: DbClient = prisma,
): Promise<boolean> {
  const { count } = await db.invitation.updateMany({
    where: { id, status: "pending" },
    data: { ...data, emailSentAt: null, emailError: null },
  });
  return count === 1;
}

/** `pending` -> `revoked`. Ritorna false se non era piu' `pending`. */
export async function markRevoked(id: string, db: DbClient = prisma): Promise<boolean> {
  const { count } = await db.invitation.updateMany({ where: { id, status: "pending" }, data: { status: "revoked" } });
  return count === 1;
}

/** Esito dell'ultimo invio: o la data di consegna o il motivo breve del fallimento. */
export async function recordEmailOutcome(
  id: string,
  outcome: { emailSentAt: Date | null; emailError: string | null },
): Promise<void> {
  await prisma.invitation.update({ where: { id }, data: outcome });
}

/** Nomi di chi ha invitato, in un colpo. `User` e' globale: si filtra per id. */
export async function namesByUserId(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

export async function organizationName(organizationId: string): Promise<string> {
  const row = await prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true } });
  return row?.name ?? "";
}

/**
 * Azienda nata dalla registrazione aperta e ancora in prova: per lei gli inviti hanno un limite
 * giornaliero piu' basso. Si legge a ogni invito (nessuna cache): quando l'abbonamento smette di
 * essere `trial` il limite torna normale subito.
 */
export async function isOpenSignupTrial(organizationId: string): Promise<boolean> {
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { signupSource: true, subscription: { select: { status: true } } },
  });
  if (organization?.signupSource !== "self_registration") return false;
  // Senza riga di abbonamento si sbaglia dalla parte prudente: limite basso.
  return (organization.subscription?.status ?? "trial") === "trial";
}
