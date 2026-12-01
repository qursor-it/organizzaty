import type { InvoicingMode, Prisma } from "@/generated/prisma/client";
import { platformDb, type PlatformDbClient } from "@/lib/db";

/**
 * Creazione di un'azienda dal pannello (B5a): `Organization`, `OrganizationSettings`,
 * `Subscription`, `Invitation` e le sole letture che servono (`PlatformSettings`, `Plan`, `User`
 * per l'email gia' registrata). Repository dedicato, per non allargare l'elenco dei modelli del
 * repository dei metadati. Righe d'azienda con `organizationId` esplicito: con `hub_platform` il
 * default della colonna (il contesto) non c'e'.
 */

/** Transazione di creazione: azienda, impostazioni, abbonamento e invito o niente. */
export function inTransaction<T>(fn: (tx: PlatformDbClient) => Promise<T>): Promise<T> {
  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
  return platformDb.$transaction(fn);
}

/** Serializza le creazioni con lo stesso indirizzo (il lock cade a fine transazione). */
export async function lockEmail(tx: PlatformDbClient, email: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`organization-create:${email}`}))`;
}

export async function emailHasAccount(tx: PlatformDbClient, email: string): Promise<boolean> {
  return (await tx.user.findFirst({ where: { email }, select: { id: true } })) !== null;
}

/** Un invito della piattaforma ancora vivo per questo indirizzo, in qualunque azienda. */
export async function hasPendingPlatformInvitation(tx: PlatformDbClient, email: string, now: Date): Promise<boolean> {
  const row = await tx.invitation.findFirst({
    where: { email, issuedByPlatform: true, status: "pending", expiresAt: { gt: now } },
    select: { id: true },
  });
  return row !== null;
}

export function findSettings(tx: PlatformDbClient) {
  return tx.platformSettings.findUnique({ where: { id: "platform" } });
}

export function findPlan(tx: PlatformDbClient, key: string) {
  return tx.plan.findUnique({ where: { key } });
}

export function insertOrganization(
  tx: PlatformDbClient,
  input: { name: string; invoicingMode: InvoicingMode; now: Date; signupSource?: "platform" | "self_registration" },
) {
  return tx.organization.create({
    data: {
      name: input.name,
      ...(input.signupSource ? { signupSource: input.signupSource } : {}),
      settings: {
        create: {
          brandName: input.name,
          invoicingMode: input.invoicingMode,
          invoiceCurrentYear: input.invoicingMode === "azienda" ? input.now.getFullYear() : null,
        },
      },
    },
    select: { id: true, name: true },
  });
}

export function insertSubscription(tx: PlatformDbClient, data: Prisma.SubscriptionUncheckedCreateInput) {
  return tx.subscription.create({ data });
}

export function insertOwnerInvitation(
  tx: PlatformDbClient,
  data: { organizationId: string; email: string; name: string; tokenHash: string; expiresAt: Date; invitedById: string },
) {
  return tx.invitation.create({
    data: { ...data, role: "owner", issuedByPlatform: true },
    select: { id: true },
  });
}

/** Esito dell'ultimo invio; mai il token ne' il corpo del messaggio. */
export async function recordEmailOutcome(
  invitationId: string,
  outcome: { emailSentAt: Date | null; emailError: string | null },
): Promise<void> {
  await platformDb.invitation.update({ where: { id: invitationId }, data: outcome });
}

// ---------------------------------------------------------------------------------------------
// Gestione dell'invito dell'owner dalla scheda dell'azienda (B5a, correzione del task 11).
// ---------------------------------------------------------------------------------------------

export interface OwnerInvitationRow {
  id: string;
  email: string;
  name: string;
  expiresAt: Date;
  emailSentAt: Date | null;
  emailError: string | null;
}

/** Inviti della piattaforma ancora `pending` (anche scaduti) di un'azienda, i piu' recenti per primi. */
export function listPendingPlatformInvitations(client: PlatformDbClient, organizationId: string): Promise<OwnerInvitationRow[]> {
  return client.invitation.findMany({
    where: { organizationId, issuedByPlatform: true, status: "pending" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, email: true, name: true, expiresAt: true, emailSentAt: true, emailError: true },
  });
}

export function findPlatformInvitation(client: PlatformDbClient, organizationId: string, id: string) {
  return client.invitation.findFirst({
    where: { id, organizationId, issuedByPlatform: true },
    select: { id: true, email: true, name: true, status: true },
  });
}

/** C'e' almeno un owner attivo (utente attivo e non eliminato) in questa azienda? */
export async function hasActiveOwner(client: PlatformDbClient, organizationId: string): Promise<boolean> {
  const row = await client.membership.findFirst({
    where: { organizationId, role: "owner", user: { isActive: true, deletedAt: null } },
    select: { id: true },
  });
  return row !== null;
}

export async function findOrganizationName(client: PlatformDbClient, organizationId: string): Promise<string | null> {
  const row = await client.organization.findFirst({ where: { id: organizationId, deletedAt: null }, select: { name: true } });
  return row?.name ?? null;
}

/** Token nuovo e scadenza nuova sulla stessa riga; vale solo finche' e' `pending`. */
export async function replaceInvitationToken(
  client: PlatformDbClient,
  id: string,
  data: { tokenHash: string; expiresAt: Date; invitedById: string },
): Promise<boolean> {
  const { count } = await client.invitation.updateMany({
    where: { id, status: "pending", issuedByPlatform: true },
    data: { ...data, emailSentAt: null, emailError: null },
  });
  return count === 1;
}

export async function revokePlatformInvitation(client: PlatformDbClient, id: string): Promise<boolean> {
  const { count } = await client.invitation.updateMany({
    where: { id, status: "pending", issuedByPlatform: true },
    data: { status: "revoked" },
  });
  return count === 1;
}

/** Revoca gli inviti pendenti della piattaforma di un'azienda; torna gli id revocati. */
export async function revokePendingPlatformInvitations(client: PlatformDbClient, organizationId: string): Promise<string[]> {
  const rows = await client.invitation.findMany({
    where: { organizationId, issuedByPlatform: true, status: "pending" },
    select: { id: true },
  });
  if (rows.length === 0) return [];
  await client.invitation.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { status: "revoked" } });
  return rows.map((r) => r.id);
}

/**
 * Revoca ogni invito `pending` di questa email nell'azienda, interno o della piattaforma, anche
 * scaduto: l'indice `Invitation_pending_per_email` ne ammette uno solo. Torna quanti ne ha revocati.
 */
export async function revokePendingForEmailInOrganization(client: PlatformDbClient, organizationId: string, email: string): Promise<number> {
  const { count } = await client.invitation.updateMany({
    where: { organizationId, email, status: "pending" },
    data: { status: "revoked" },
  });
  return count;
}
