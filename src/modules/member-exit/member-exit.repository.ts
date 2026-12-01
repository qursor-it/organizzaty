import { platformDb, type PlatformDbClient, type TxClient } from "@/lib/db";
import { lockEmail } from "../platform/organization-create.repository";

/**
 * Accesso ai dati dell'uscita di un membro (C2, 13a). Solo `platformDb`: il membro di un'azienda `deleting` o
 * `suspended` deve poter uscire anche quando la guardia chiude le scritture del client app, e la transazione
 * tocca la riga `User` (senza azienda). Ogni query ha `organizationId` esplicito.
 */

export function inTransaction<T>(fn: (tx: PlatformDbClient) => Promise<T>): Promise<T> {
  // eslint-disable-next-line no-restricted-syntax -- platformDb: l'uscita vale anche in aziende sospese o in cancellazione; organizationId esplicito in ogni query
  return platformDb.$transaction((tx) => fn(tx), { timeout: 30_000 });
}

/** Stesso lock dell'email di C1 (registrazione e creazione dal pannello). */
export { lockEmail };

/** Lock per azienda sugli owner: serializza uscite, retrocessioni e disattivazioni. Vale tra ruoli diversi. */
export async function lockOrganizationOwners(tx: PlatformDbClient | TxClient, organizationId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtext(${`owners:${organizationId}`}))) l`;
}

/** Owner attivi dell'azienda, escluso `exceptUserId`. L'account macchina non conta. */
export async function countActiveOwnersExcept(
  tx: PlatformDbClient | TxClient,
  organizationId: string,
  exceptUserId: string,
): Promise<number> {
  return tx.membership.count({
    where: {
      organizationId,
      role: "owner",
      userId: { not: exceptUserId },
      user: { isActive: true, deletedAt: null, isServiceAccount: false },
    },
  });
}

export function loadMember(tx: PlatformDbClient, userId: string, organizationId: string) {
  return tx.membership.findFirst({
    where: { userId, organizationId },
    select: { id: true, role: true, user: { select: { email: true, isServiceAccount: true } } },
  });
}

export async function isPlatformAdmin(tx: PlatformDbClient, userId: string): Promise<boolean> {
  return (await tx.platformAdmin.findUnique({ where: { userId }, select: { userId: true } })) !== null;
}

/**
 * `startedAt` della cancellazione dell'azienda, letto con FOR SHARE: se la Partenza del motore (markStarted) sta scrivendo
 * l'uscita aspetta e vede il valore nuovo; se arriva dopo, e' la Partenza ad aspettare la fine dell'uscita.
 */
export async function deletionStartedAt(tx: PlatformDbClient, organizationId: string): Promise<Date | null> {
  const rows = await tx.$queryRaw<{ startedAt: Date | null; state: string }[]>`SELECT "startedAt", "state" FROM "OrganizationDeletion" WHERE "organizationId" = ${organizationId} FOR SHARE`;
  const row = rows[0];
  return row && row.state !== "cancelled" ? row.startedAt : null;
}

export async function userEmail(userId: string): Promise<string | null> {
  const row = await platformDb.user.findUnique({ where: { id: userId }, select: { email: true } });
  return row?.email ?? null;
}

/** Conteggio delle righe di una voce del registro per quell'utente in quell'azienda (where con $1 e $2). */
export async function countByWhere(table: string, where: string, userId: string, organizationId: string): Promise<number> {
  const rows = await platformDb.$queryRawUnsafe<{ n: bigint }[]>(
    `SELECT count(*) AS n FROM "${table}" WHERE ${where} AND $1::text IS NOT NULL AND $2::text IS NOT NULL`,
    userId,
    organizationId,
  );
  return Number(rows[0]?.n ?? 0);
}

/** Task assegnati a lui, attivi e non cancellati. */
export async function countAssignedTasks(userId: string, organizationId: string, db: PlatformDbClient | TxClient = platformDb): Promise<number> {
  return db.task.count({ where: { organizationId, assignedToId: userId, deletedAt: null, archivedAt: null, status: { notIn: ["done", "cancelled", "archived"] } } });
}

export async function countDraftQuotes(userId: string, organizationId: string, db: PlatformDbClient | TxClient = platformDb): Promise<number> {
  return db.quote.count({ where: { organizationId, issuedByUserId: userId, status: "draft" } });
}

/** Owner attivi che restano (destinatari di avvisi e email). */
export function remainingOwners(tx: PlatformDbClient, organizationId: string, exceptUserId: string) {
  return tx.membership.findMany({
    where: { organizationId, role: "owner", userId: { not: exceptUserId }, user: { isActive: true, deletedAt: null, isServiceAccount: false } },
    select: { user: { select: { id: true, name: true, email: true } } },
  });
}

/** La persona ha una membership in un'altra azienda: uscendo l'account resta. */
export async function hasOtherMembership(userId: string, organizationId: string): Promise<boolean> {
  return (await platformDb.membership.count({ where: { userId, organizationId: { not: organizationId } } })) > 0;
}
