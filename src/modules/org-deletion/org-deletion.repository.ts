import type { Prisma } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { enqueueErasureEvent } from "@/modules/account-erasure/erasure-ledger";

/**
 * Cancellazione di un'azienda (C2): righe di sola piattaforma (`OrganizationDeletion`) e le poche letture/scritture
 * sull'azienda che il motore fa con `hub_platform`, sempre con `organizationId` esplicito (il ruolo non ha RLS).
 */

export const LEASE_MS = 10 * 60 * 1000;
/** Sopra i 20 s dello `statement_timeout` di ogni lotto. */
export const BATCH_TX_TIMEOUT_MS = 25_000;

export type DeletionRow = Awaited<ReturnType<typeof getDeletion>>;

export function getDeletion(organizationId: string) {
  return platformDb.organizationDeletion.findUnique({ where: { organizationId } });
}

/** Lo stato di abbonamento dell'azienda (`deleting` e' l'unico interruttore letto dalla guardia). */
export async function getSubscriptionStatus(organizationId: string) {
  const row = await platformDb.subscription.findUnique({ where: { organizationId }, select: { status: true } });
  return row?.status ?? null;
}

export async function getDeletionRunEnabled(): Promise<boolean> {
  const row = await platformDb.platformSettings.findUnique({ where: { id: "platform" }, select: { deletionRunEnabled: true } });
  return row?.deletionRunEnabled === true;
}

/**
 * Il lease: un'istruzione sola, quindi due giri insieme non lavorano entrambi.
 * Ritorna il valore di `leaseUntil` scritto, che e' il gettone del giro (rinnovo e rilascio lo richiedono uguale), o `null` se il lease e' di un altro.
 */
export async function claimLease(organizationId: string, now: Date): Promise<Date | null> {
  const token = new Date(now.getTime() + LEASE_MS);
  const { count } = await platformDb.organizationDeletion.updateMany({
    where: {
      organizationId,
      state: { in: ["scheduled", "running"] },
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
    },
    data: { leaseUntil: token },
  });
  return count === 1 ? token : null;
}

/** Rinnova il lease solo se e' ancora il mio gettone. Ritorna il nuovo gettone, o `null` se il lease non e' piu' mio. */
export async function renewLease(organizationId: string, token: Date, nowMs: number): Promise<Date | null> {
  const next = new Date(nowMs + LEASE_MS);
  const { count } = await platformDb.organizationDeletion.updateMany({
    where: { organizationId, leaseUntil: token },
    data: { leaseUntil: next },
  });
  return count === 1 ? next : null;
}

/** Rilascia solo il lease col mio gettone: quello di un altro giro non si tocca. */
export async function releaseLease(organizationId: string, token: Date): Promise<void> {
  await platformDb.organizationDeletion.updateMany({ where: { organizationId, leaseUntil: token }, data: { leaseUntil: null } });
}

/**
 * Chiude il cancello: da qui un'esportazione nuova viene rifiutata. Scrive solo se la richiesta e' ancora
 * `scheduled` o `running` (un annullo arrivato nel frattempo non si sovrascrive) e non sposta un `startedAt` gia' scritto.
 * `false` = la richiesta non e' piu' da eseguire.
 */
export async function markStarted(organizationId: string, now: Date): Promise<boolean> {
  // Oltre il punto di non ritorno l'evento del registro e' gia' vero: lo si accoda nella stessa transazione della Partenza,
  // cosi' un ripristino da un dump di prima della richiesta lo trova anche se la cancellazione e' solo partita.
  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda in contesto, organizationId esplicito nelle query
  const count = await platformDb.$transaction(async (tx) => {
    const { count: n } = await tx.organizationDeletion.updateMany({
      where: { organizationId, startedAt: null, state: { in: ["scheduled", "running"] }, scheduledFor: { lte: now } },
      data: { startedAt: now, state: "running" },
    });
    if (n === 1) await enqueueErasureEvent(tx, { kind: "organization", id: organizationId, at: now });
    return n;
  });
  if (count === 1) return true;
  const row = await getDeletion(organizationId);
  return row !== null && row.startedAt !== null && (row.state === "scheduled" || row.state === "running");
}

export async function updateDeletion(organizationId: string, data: Prisma.OrganizationDeletionUpdateManyMutationInput): Promise<void> {
  await platformDb.organizationDeletion.updateMany({ where: { organizationId }, data });
}

export async function recordFailure(organizationId: string, message: string): Promise<void> {
  await platformDb.organizationDeletion.updateMany({
    where: { organizationId },
    data: { lastError: message.slice(0, 500), attempts: { increment: 1 } },
  });
}

/** Esportazioni ancora in corso (`queued` o `running`): con una viva la Partenza rimanda. */
export async function countActiveExports(organizationId: string): Promise<number> {
  return platformDb.exportJob.count({ where: { organizationId, status: { in: ["queued", "running"] } } });
}

export async function listExportJobIds(organizationId: string): Promise<string[]> {
  const rows = await platformDb.exportJob.findMany({ where: { organizationId }, select: { id: true } });
  return rows.map((r) => r.id);
}

/** Revoca i consensi del supporto ancora vivi (anche scaduti e mai revocati). */
export async function revokeSupportGrants(organizationId: string, now: Date): Promise<number> {
  const { count } = await platformDb.supportAccessGrant.updateMany({
    where: { organizationId, revokedAt: null },
    data: { revokedAt: now },
  });
  return count;
}

/** Il client di piattaforma per le letture del motore (raccolta delle chiavi dei file). */
export function platformClient() {
  return platformDb;
}

/**
 * Un lotto: una transazione, `statement_timeout` di 20 secondi. `sql` contiene `"organizationId" = $1` e `LIMIT $2`.
 * Ritorna le righe toccate.
 */
export async function runBatch(sql: string, organizationId: string, limit: number): Promise<number> {
  // Il timeout della transazione di Prisma (5 s di default su platformDb) deve stare sopra lo statement_timeout, altrimenti vince lui.
  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda in contesto, organizationId e' nel testo SQL
  return platformDb.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '20s'`);
    return tx.$executeRawUnsafe(sql, organizationId, limit);
  }, { timeout: BATCH_TX_TIMEOUT_MS });
}

/** C'e' ancora almeno una riga dell'azienda nella tabella? (`quotedTable` viene dall'ordine di cancellazione, quotato dal chiamante). */
export async function tableHasRows(quotedTable: string, organizationId: string): Promise<boolean> {
  const rows = await platformDb.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM ${quotedTable} WHERE "organizationId" = $1 LIMIT 1`, organizationId);
  return rows.length > 0;
}

/** Di quei nomi, quali database esistono ancora (i `hub_export_<id>` dei job dell'azienda). */
export async function existingDatabases(names: string[]): Promise<string[]> {
  if (names.length === 0) return [];
  const rows = await platformDb.$queryRaw<{ datname: string }[]>`SELECT datname FROM pg_database WHERE datname = ANY(${names})`;
  return rows.map((r) => r.datname);
}

export const FINAL_TX_TIMEOUT_MS = 65_000;

/** La transazione finale: una sola, con timeout esplicito (sopra lo `statement_timeout` di 60 s). */
export async function runFinal<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda in contesto, organizationId esplicito nelle query
  return platformDb.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '60s'`);
      return fn(tx);
    },
    { timeout: FINAL_TX_TIMEOUT_MS },
  );
}

// ---- Richiesta e annullo (6a-ii): solo platformDb, una transazione per gesto ----

export async function getOrganizationName(organizationId: string): Promise<string | null> {
  const row = await platformDb.organization.findUnique({ where: { id: organizationId }, select: { name: true } });
  return row?.name ?? null;
}

/** Impostazioni lette alla richiesta: i giorni di attesa si fissano qui e non si spostano piu'. */
export async function getDeletionSettings(): Promise<{ graceDays: number; runEnabled: boolean }> {
  const row = await platformDb.platformSettings.findUnique({
    where: { id: "platform" },
    select: { deletionGraceDays: true, deletionRunEnabled: true },
  });
  return { graceDays: row?.deletionGraceDays ?? 30, runEnabled: row?.deletionRunEnabled === true };
}

export type DeletionTx = Prisma.TransactionClient;

/** Una transazione su platformDb per richiesta e annullo. */
export function inTransaction<T>(fn: (tx: DeletionTx) => Promise<T>): Promise<T> {
  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda in contesto, organizationId esplicito nelle query
  return platformDb.$transaction(fn);
}

export type RequestWrite =
  | { ok: true; previousStatus: "trial" | "active" | "suspended"; revokedGrants: number }
  | { ok: false; reason: "no_subscription" | "already_deleting" | "status_not_allowed" | "changed" };

/**
 * Entra in `deleting`: scrive o riscrive la riga, porta lo stato a `deleting`, azzera gli avvisi e revoca
 * i consensi del supporto vivi. L'update dello stato e' condizionato allo stato letto: due richieste insieme non passano entrambe.
 */
export async function writeRequest(
  tx: DeletionTx,
  p: {
    organizationId: string;
    origin: "owner" | "platform" | "locked_expiry";
    requestedById: string | null;
    now: Date;
    scheduledFor: Date;
    allowSuspended: boolean;
    /** L'avviso finale letto dal chiamante: se nel frattempo e' cambiato (azienda riattivata, avvisi azzerati) la richiesta non parte. */
    expectNotice?: { days: number; warnedAt: Date };
  },
): Promise<RequestWrite> {
  const sub = await tx.subscription.findUnique({ where: { organizationId: p.organizationId }, select: { status: true } });
  if (!sub) return { ok: false, reason: "no_subscription" };
  if (sub.status === "deleting") return { ok: false, reason: "already_deleting" };
  if (sub.status !== "trial" && sub.status !== "active" && !(p.allowSuspended && sub.status === "suspended")) {
    return { ok: false, reason: "status_not_allowed" };
  }
  const flipped = await tx.subscription.updateMany({
    where: {
      organizationId: p.organizationId,
      status: sub.status,
      ...(p.expectNotice ? { lastDeletionWarningDays: p.expectNotice.days, deletionWarnedAt: p.expectNotice.warnedAt } : {}),
    },
    data: { status: "deleting", lastDeletionWarningDays: null, deletionWarnedAt: null },
  });
  if (flipped.count !== 1) return { ok: false, reason: p.expectNotice ? "changed" : "already_deleting" };
  const fresh = {
    origin: p.origin,
    requestedById: p.requestedById,
    requestedAt: p.now,
    scheduledFor: p.scheduledFor,
    previousStatus: sub.status,
    state: "scheduled",
    phase: null,
    startedAt: null,
    leaseUntil: null,
    attempts: 0,
    lastError: null,
    progress: {},
    cancelledAt: null,
    completedAt: null,
  };
  await tx.organizationDeletion.upsert({
    where: { organizationId: p.organizationId },
    create: { organizationId: p.organizationId, ...fresh },
    update: fresh,
  });
  const { count } = await tx.supportAccessGrant.updateMany({
    where: { organizationId: p.organizationId, revokedAt: null },
    data: { revokedAt: p.now },
  });
  return { ok: true, previousStatus: sub.status, revokedGrants: count };
}

export type CancelWrite = { ok: true; previousStatus: "trial" | "active" | "suspended" } | { ok: false; reason: "not_requested" | "too_late" | "restore" };

/**
 * L'annullo: UNA istruzione con `state = 'scheduled' AND startedAt IS NULL` (il motore scrive `startedAt` con la condizione
 * speculare), poi il ritorno allo stato di prima senza toccare le date.
 */
export async function writeCancel(tx: DeletionTx, organizationId: string, now: Date): Promise<CancelWrite> {
  const row = await tx.organizationDeletion.findUnique({ where: { organizationId }, select: { previousStatus: true, state: true, origin: true } });
  if (!row || (row.state !== "scheduled" && row.state !== "running")) return { ok: false, reason: "not_requested" };
  // Una cancellazione riapplicata dopo un ripristino non si annulla: l'azienda era gia' stata cancellata.
  if (row.origin === "restore") return { ok: false, reason: "restore" };
  const { count } = await tx.organizationDeletion.updateMany({
    where: { organizationId, state: "scheduled", startedAt: null, origin: { not: "restore" } },
    data: { state: "cancelled", cancelledAt: now, leaseUntil: null },
  });
  if (count !== 1) {
    // Origin letto senza lock: se nel frattempo e' diventata un ripristino, il motivo e' quello.
    const again = await tx.organizationDeletion.findUnique({ where: { organizationId }, select: { origin: true } });
    return { ok: false, reason: again?.origin === "restore" ? "restore" : "too_late" };
  }
  const restored = await tx.subscription.updateMany({
    where: { organizationId, status: "deleting" },
    data: { status: row.previousStatus, lastDeletionWarningDays: null, deletionWarnedAt: null },
  });
  if (restored.count !== 1) throw new Error("Stato dell'abbonamento inatteso durante l'annullo");
  return { ok: true, previousStatus: row.previousStatus as "trial" | "active" | "suspended" };
}

/** La riga di cancellazione di un'azienda (sola lettura, per la scheda del pannello). */
export async function findDeletionRow(organizationId: string) {
  return platformDb.organizationDeletion.findUnique({ where: { organizationId } });
}

/** L'account ha una password? Decide quali campi di conferma mostra la scheda (senza password: il rimando a "Password dimenticata"). */
export async function userHasPassword(userId: string): Promise<boolean> {
  const row = await platformDb.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  return Boolean(row?.passwordHash);
}
