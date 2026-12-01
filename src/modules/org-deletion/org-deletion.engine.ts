import { randomUUID } from "node:crypto";
import pg from "pg";
import { databaseUrls, exportDatabaseUrl } from "@/lib/db/rls-session";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { createStorageProvider } from "@/lib/storage";
import type { StorageProvider } from "@/lib/storage/types";
import { cleanupExports } from "@/modules/exports/export.job";
import { enqueueErasureEvent, flushErasureEventsAt } from "@/modules/account-erasure/erasure-ledger";
import { eraseUser } from "@/modules/account-erasure/erase-user";
import { dropScratchDatabases, scratchName } from "@/modules/exports/export.scratch";
import { writePlatformAudit } from "@/modules/platform/platform-audit";
import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { collectUnprefixedKeys, deleteOrganizationFiles, listRemainingFiles } from "./org-deletion.files";
import { deletionOrder } from "./org-deletion.order";
import { notifyDeletionFinished, notifyDeletionStarted } from "./org-deletion.notify";
import * as repo from "./org-deletion.repository";

/**
 * Motore di cancellazione di un'azienda (C2): lease, Partenza e le fasi `files`, `rows`, `verify` e `final`.
 */

export type DeletionOutcome = "done" | "continued" | "postponed" | "skipped";
export type DeletionResult = { outcome: DeletionOutcome; detail: string };

/** Agganci solo per i test: osservano o fermano il giro, non cambiano mai l'SQL. Il cron non li passa. */
export type DeletionTestHooks = {
  /** Vede ogni DELETE e UPDATE prima che parta (puo' essere asincrona). */
  onStatement?: (sql: string) => void | Promise<void>;
  /** Dopo aver preso il lease, prima di rileggere i cancelli. */
  afterClaim?: () => Promise<void>;
  /** Dopo la rilettura dei cancelli, prima della Partenza. */
  afterGates?: () => Promise<void>;
  /** Ferma il giro (`continued`) dopo questo numero di lotti. */
  failAfterBatches?: number;
  /** Ferma il giro (`continued`) appena finita questa fase. */
  stopAfterPhase?: "files" | "rows" | "verify";
  /** Lancia dentro la transazione finale, dopo tutte le scritture: deve tornare indietro per intero. */
  failInFinal?: boolean;
};

export type DeletionRunOptions = {
  now?: Date;
  /** Epoch ms oltre il quale non si inizia un lotto. */
  deadline?: number;
  batchSize?: number;
  storage?: StorageProvider;
  /**
   * Punto di aggancio per le email "e' iniziata" (task 6c). Chiamato una volta, a Partenza fatta; di default manda le email di `org-deletion.notify`.
   * Se lancia, il giro fallisce e la Partenza si ripete al giro dopo: deve essere idempotente.
   */
  onStarted?: (info: { organizationId: string }) => Promise<void>;
  /**
   * Punto di aggancio per l'email di fine (task 6c). Chiamato dopo il commit della transazione finale, best effort
   * (un errore si registra e non cambia l'esito). I destinatari sono letti dentro la transazione, prima di togliere le membership.
   */
  onFinished?: (info: { organizationId: string; organizationName?: string | null; recipients: { email: string; name: string }[] }) => Promise<void>;
  testHooks?: DeletionTestHooks;
};

/** Troppi residui per l'ultimo giro: la transazione finale torna indietro e si riprende dalle righe. */
class FinalTooBigError extends Error {}

/** Il lease non e' piu' mio (scaduto e preso da un altro giro): si esce senza scrivere altro. */
class LeaseLostError extends Error {}

const skipped = (detail: string): DeletionResult => ({ outcome: "skipped", detail });

/** Identificatore SQL tra virgolette, con quelle interne raddoppiate. */
export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** I cancelli. `null` = si puo' lavorare, altrimenti il motivo per saltare. Lettura sempre fresca. */
async function gateReason(organizationId: string, now: Date): Promise<string | null> {
  const deletion = await repo.getDeletion(organizationId);
  if (!deletion || (deletion.state !== "scheduled" && deletion.state !== "running")) return "nessuna cancellazione in corso";
  if ((await repo.getSubscriptionStatus(organizationId)) !== "deleting") return "l'azienda non e' in cancellazione";
  if (deletion.scheduledFor.getTime() > now.getTime()) return "data di cancellazione non ancora arrivata";
  if (!(await repo.getDeletionRunEnabled())) return "cancellazione spenta dalla piattaforma";
  return null;
}

export async function runOrganizationDeletion(organizationId: string, opts: DeletionRunOptions = {}): Promise<DeletionResult> {
  const now = opts.now ?? new Date();
  const hooks = opts.testHooks ?? {};
  if (organizationId === DEFAULT_ORGANIZATION_ID) return skipped("azienda predefinita: non si cancella");

  // I cancelli si leggono prima del lease (un'azienda che non e' da cancellare non riceve scritture)
  // e di nuovo dentro il lease: una richiesta annullata nel frattempo non parte.
  const before = await gateReason(organizationId, now);
  if (before) return skipped(before);
  const claimed = await repo.claimLease(organizationId, now);
  if (!claimed) return skipped("un altro giro sta lavorando");

  /** Il gettone del giro e' il valore di `leaseUntil`: si rinnova solo se e' ancora il mio. */
  let lease: Date = claimed;
  const renew = async () => {
    const next = await repo.renewLease(organizationId, lease, Date.now());
    if (!next) throw new LeaseLostError();
    lease = next;
  };
  const mayContinue = async () => !(opts.deadline !== undefined && Date.now() >= opts.deadline) && (await repo.getDeletionRunEnabled());

  try {
    await hooks.afterClaim?.();
    const inside = await gateReason(organizationId, now);
    if (inside) return skipped(inside);
    await hooks.afterGates?.();
    await renew();

    const deletion = await repo.getDeletion(organizationId);
    if (!deletion?.phase) {
      const departed = await depart(organizationId, now, opts);
      if (departed) return departed;
    }
    if (!(await mayContinue())) return { outcome: "continued", detail: "interruttore spento o tempo del giro finito prima dei file" };

    if (!deletion?.phase || deletion.phase === "files") {
      const wait = await syncExports(organizationId, now, opts);
      if (wait) return wait;
      await renew();
      const storage = opts.storage ?? createStorageProvider();
      const keys = await collectUnprefixedKeys(repo.platformClient(), organizationId);
      const { deleted } = await deleteOrganizationFiles(storage, organizationId, keys);
      // Il numero dei file tolti va nell'avanzamento (il pannello lo mostra); se il giro e' ripreso si somma, non si sostituisce.
      const current = (await repo.getDeletion(organizationId))?.progress as { files?: number } | null;
      const files = (typeof current?.files === "number" ? current.files : 0) + deleted;
      await repo.updateDeletion(organizationId, { phase: "rows", progress: { ...(current ?? {}), files } });
    }
    if (hooks.stopAfterPhase === "files") return { outcome: "continued", detail: "fermo dopo i file (prova)" };
    let phase = (await repo.getDeletion(organizationId))?.phase;
    if (phase === "rows") {
      const wait = await syncExports(organizationId, now, opts);
      if (wait) return wait;
      await renew();
      const stopped = await deleteRows(organizationId, opts, renew);
      if (stopped) return stopped;
      if (hooks.stopAfterPhase === "rows") return { outcome: "continued", detail: "fermo dopo le righe (prova)" };
      phase = "verify";
    }
    if (phase === "verify") {
      if (!(await mayContinue())) return { outcome: "continued", detail: "interruttore spento o tempo del giro finito prima della verifica" };
      await renew();
      const back = await verify(organizationId, opts);
      if (back) return back;
      await repo.updateDeletion(organizationId, { phase: "final" });
      if (hooks.stopAfterPhase === "verify") return { outcome: "continued", detail: "fermo dopo la verifica (prova)" };
      phase = "final";
    }
    if (phase === "final") {
      // La transazione finale puo' durare fino a FINAL_TX_TIMEOUT_MS: senza tempo per finirla si riprende al giro dopo.
      const tight = opts.deadline !== undefined && opts.deadline - Date.now() < repo.FINAL_TX_TIMEOUT_MS + FINAL_MARGIN_MS;
      if (tight || !(await mayContinue())) return { outcome: "continued", detail: "tempo del giro o interruttore: la transazione finale al giro dopo" };
      await renew();
      return await finalize(organizationId, now, opts);
    }
    return { outcome: "continued", detail: `fase ${phase ?? "?"} sconosciuta` };
  } catch (error) {
    if (error instanceof LeaseLostError) return skipped("il lease e' passato a un altro giro");
    // L'errore vero non si perde se anche la registrazione fallisce (database giu').
    await repo
      .recordFailure(organizationId, error instanceof Error ? error.message : String(error))
      .catch((e) => console.error("[org-deletion] errore non registrato:", e));
    throw error;
  } finally {
    await repo.releaseLease(organizationId, lease).catch((e) => console.error("[org-deletion] lease non rilasciato:", e));
  }
}

const DEFAULT_BATCH = 2000;

/** Fase `rows`: lotti da `batchSize`, una transazione per lotto. Tra un lotto e l'altro si rinnova il lease e si ricontrollano interruttore e scadenza. */
async function deleteRows(organizationId: string, opts: DeletionRunOptions, renew: () => Promise<void>): Promise<DeletionResult | null> {
  const hooks = opts.testHooks ?? {};
  const batchSize = opts.batchSize ?? DEFAULT_BATCH;
  const order = await loadOrder();
  const initial = (await repo.getDeletion(organizationId))?.progress as { rows?: Record<string, number> } | null;
  const rows: Record<string, number> = { ...(initial?.rows ?? {}) };
  let batches = 0;

  /** `false` = ci si ferma (interruttore spento, scadenza, limite di prova). */
  const mayContinue = async (): Promise<boolean> => {
    if (hooks.failAfterBatches !== undefined && batches >= hooks.failAfterBatches) return false;
    if (opts.deadline !== undefined && Date.now() >= opts.deadline) return false;
    return repo.getDeletionRunEnabled();
  };
  const saveProgress = async () => {
    const current = (await repo.getDeletion(organizationId))?.progress as Record<string, unknown> | null;
    await repo.updateDeletion(organizationId, { progress: { ...(current ?? {}), rows } });
  };

  const runBatches = async (table: string, sql: string, count: boolean): Promise<boolean> => {
    for (;;) {
      if (!(await mayContinue())) return false;
      await renew();
      await hooks.onStatement?.(sql);
      const n = await repo.runBatch(sql, organizationId, batchSize);
      batches += 1;
      if (count) rows[table] = (rows[table] ?? 0) + n;
      if (n < batchSize) return true;
    }
  };

  for (const { table, column } of order.selfReferences) {
    const t = quoteIdent(table);
    const c = quoteIdent(column);
    const sql =
      `UPDATE ${t} SET ${c} = NULL WHERE "organizationId" = $1 AND ctid = ANY (ARRAY(SELECT ctid FROM ${t} WHERE "organizationId" = $1 AND ${c} IS NOT NULL LIMIT $2))`;
    if (!(await runBatches(table, sql, false))) {
      await saveProgress();
      return { outcome: "continued", detail: `fermo prima di finire ${table}` };
    }
  }
  for (const table of order.tables) {
    const t = quoteIdent(table);
    const sql = `DELETE FROM ${t} WHERE "organizationId" = $1 AND ctid = ANY (ARRAY(SELECT ctid FROM ${t} WHERE "organizationId" = $1 LIMIT $2))`;
    const finished = await runBatches(table, sql, true);
    await saveProgress();
    if (!finished) return { outcome: "continued", detail: `fermo dentro ${table}` };
  }
  await repo.updateDeletion(organizationId, { phase: "verify" });
  return null;
}

async function loadOrder() {
  const client = new pg.Client({ connectionString: databaseUrls().platform });
  await client.connect();
  try {
    return await deletionOrder(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

/**
 * Pulisce le esportazioni dell'azienda, unisce gli id dei suoi job in `progress.exportJobIds` (unione, mai sostituzione:
 * un job nato dopo la Partenza entra al giro dopo) e rimanda se ne resta uno `queued` o `running`, senza contare un tentativo.
 */
async function syncExports(organizationId: string, now: Date, opts: DeletionRunOptions): Promise<DeletionResult | null> {
  await cleanupExports({ organizationId, storage: opts.storage, now });
  const ids = await repo.listExportJobIds(organizationId);
  const current = await repo.getDeletion(organizationId);
  const progress = (current?.progress ?? {}) as { exportJobIds?: string[] };
  const merged = [...new Set([...(progress.exportJobIds ?? []), ...ids])];
  await repo.updateDeletion(organizationId, { progress: { ...progress, exportJobIds: merged } });
  if ((await repo.countActiveExports(organizationId)) > 0) return { outcome: "postponed", detail: "un'esportazione e' ancora in corso" };
  return null;
}

/** La Partenza. `null` = fatta, si prosegue; altrimenti l'esito con cui il giro finisce. */
async function depart(organizationId: string, now: Date, opts: DeletionRunOptions): Promise<DeletionResult | null> {
  // Il punto di non ritorno per primo: da qui un'esportazione nuova viene rifiutata. Se la richiesta e' stata annullata, non parte.
  if (!(await repo.markStarted(organizationId, now))) return skipped("richiesta annullata prima della Partenza");
  await flushErasureEventsAt(now, opts.storage);
  const wait = await syncExports(organizationId, now, opts);
  if (wait) return wait;
  await repo.revokeSupportGrants(organizationId, now);
  await (opts.onStarted ?? notifyDeletionStarted)({ organizationId });
  await repo.updateDeletion(organizationId, { state: "running", phase: "files" });
  return null;
}

const MAX_VERIFY_ATTEMPTS = 5;
const FINAL_MARGIN_MS = 10_000;

/**
 * Fase `verify`: ogni tabella dell'ordine a zero righe, nessun file sotto il prefisso, nessun database `hub_export_<id>`.
 * `null` = tutto a zero. Altrimenti si torna a `files` (file o database) o a `rows`, contando un tentativo; dopo 5 tentativi
 * resta qui con `lastError` (il segnale nel pannello).
 */
async function verify(organizationId: string, opts: DeletionRunOptions): Promise<DeletionResult | null> {
  const order = await loadOrder();
  const storage = opts.storage ?? createStorageProvider();
  const leftovers: string[] = [];
  for (const table of order.tables) if (await repo.tableHasRows(quoteIdent(table), organizationId)) leftovers.push(table);
  const files = await listRemainingFiles(storage, organizationId);
  const current = await repo.getDeletion(organizationId);
  const progress = (current?.progress ?? {}) as { exportJobIds?: string[]; verifyAttempts?: number };
  const scratchNames = (progress.exportJobIds ?? []).map(scratchName);
  let scratch = await repo.existingDatabases(scratchNames);
  if (scratch.length > 0) {
    // I database di esportazione si tolgono qui: le righe ExportJob non ci sono piu', la pulizia per azienda non li trova.
    await dropScratchDatabases(exportDatabaseUrl() ?? databaseUrls().platform, progress.exportJobIds ?? []);
    scratch = await repo.existingDatabases(scratchNames);
  }
  if (leftovers.length === 0 && files === 0 && scratch.length === 0) return null;

  const detail = `verifica non a zero: righe in ${leftovers.length} tabelle, ${files} file, ${scratch.length} database di esportazione`;
  // Il contatore e' della sola verifica: gli errori transitori delle altre fasi non lo consumano.
  const verifyAttempts = progress.verifyAttempts ?? 0;
  if (verifyAttempts >= MAX_VERIFY_ATTEMPTS) {
    await repo.updateDeletion(organizationId, { lastError: detail.slice(0, 500) });
    return { outcome: "continued", detail: `${detail}; troppi tentativi, resta in verify` };
  }
  await repo.updateDeletion(organizationId, {
    lastError: detail.slice(0, 500),
    progress: { ...progress, verifyAttempts: verifyAttempts + 1 },
    phase: files > 0 ? "files" : "rows",
  });
  return { outcome: "continued", detail };
}

/** Fase `final`: una transazione sola. Vedi il brief del Task 5d, punto 5. */
async function finalize(organizationId: string, now: Date, opts: DeletionRunOptions): Promise<DeletionResult> {
  const order = await loadOrder();
  const batchSize = opts.batchSize ?? DEFAULT_BATCH;
  const hooks = opts.testHooks ?? {};
  let summary: { organizationName: string | null; recipients: { email: string; name: string }[]; residues: number; usersErased: number };
  try {
    summary = await repo.runFinal(async (tx) => {
      // Blocca i figli nuovi: un INSERT con questa azienda aspetta la fine della transazione e poi fallisce sulla chiave esterna.
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;

      // Ultimo giro: i residui si cancellano. Se sono troppi, si torna indietro e si riprende dalle righe.
      let residues = 0;
      for (const table of order.tables) {
        const t = quoteIdent(table);
        const n = await tx.$executeRawUnsafe(
          `DELETE FROM ${t} WHERE "organizationId" = $1 AND ctid = ANY (ARRAY(SELECT ctid FROM ${t} WHERE "organizationId" = $1 LIMIT $2))`,
          organizationId,
          batchSize,
        );
        if (n >= batchSize) throw new FinalTooBigError(table);
        residues += n;
      }

      // I destinatari dell'email di fine, prima di togliere le membership.
      // Stesso filtro di `findMailRecipients`: niente disattivati, cancellati o account macchina. Il nome serve all'oggetto dell'email.
      const organizationName = (await tx.organization.findUnique({ where: { id: organizationId }, select: { name: true } }))?.name ?? null;
      const people = await tx.membership.findMany({
        where: { organizationId },
        select: { user: { select: { email: true, name: true, deletedAt: true, isActive: true, isServiceAccount: true } } },
      });
      const recipients = [...new Map(people.filter((m) => !m.user.deletedAt && m.user.isActive && !m.user.isServiceAccount).map((m) => [m.user.email, { email: m.user.email, name: m.user.name }])).values()];

      const members = await tx.membership.findMany({ where: { organizationId }, select: { userId: true } });
      await tx.userModuleAccess.deleteMany({ where: { organizationId } });
      await tx.membership.deleteMany({ where: { organizationId } });
      const tombstones = await tx.user.findMany({ where: { erasedFromOrganizationId: organizationId }, select: { id: true } });
      // In ordine: due fasi finali con utenti in comune prendono i lock di eraseUser nello stesso ordine.
      const userIds = [...new Set([...members.map((m) => m.userId), ...tombstones.map((u) => u.id)])].sort();
      let usersErased = 0;
      const keys: string[] = [];
      for (const userId of userIds) {
        // Le EmailAccount (chiave esterna RESTRICT) sono tabelle dell'ordine: il giro qui sopra le ha gia' tolte.
        // Chi e' citato dal registro di un'altra azienda viva (AuditLog.userId) non si cancella: la cancellazione vera metterebbe NULL
        // su quelle righe e lo storico smetterebbe di dire "Ex membro". Diventa (o resta) un tombstone di quell'azienda; se ne citano
        // piu' di una, la prima per id.
        const cited = await tx.auditLog.findFirst({
          where: { userId, organizationId: { not: organizationId } },
          orderBy: { organizationId: "asc" },
          select: { organizationId: true },
        });
        const elsewhere = cited ? await tx.membership.findFirst({ where: { userId }, select: { id: true } }) : null;
        if (cited && !elsewhere) {
          const current = await tx.user.findUnique({ where: { id: userId }, select: { erasedAt: true } });
          if (current?.erasedAt) {
            await tx.user.update({ where: { id: userId }, data: { erasedFromOrganizationId: cited.organizationId } });
          } else {
            const t = await eraseUser(tx, userId, "tombstone", { leavingOrganizationId: cited.organizationId, now });
            keys.push(...t.storageKeys);
          }
          continue;
        }
        const r = await eraseUser(tx, userId, "hard", { leavingOrganizationId: organizationId, now });
        if (r.erased) usersErased += 1;
        keys.push(...r.storageKeys);
      }
      for (const key of new Set(keys)) {
        await tx.$executeRaw`
          INSERT INTO "PendingStorageOp" ("id", "op", "key", "createdAt") VALUES (${randomUUID()}, 'delete', ${key}, now())
          ON CONFLICT ("key") DO NOTHING`;
      }

      await tx.organizationSettings.deleteMany({ where: { organizationId } });
      await tx.subscription.deleteMany({ where: { organizationId } });
      await tx.organization.delete({ where: { id: organizationId } });
      await tx.organizationDeletion.updateMany({ where: { organizationId }, data: { state: "done", completedAt: now } });
      await enqueueErasureEvent(tx, { kind: "organization", id: organizationId, at: now });
      if (hooks.failInFinal) throw new Error("arresto di prova dentro la transazione finale");
      return { organizationName, recipients, residues, usersErased };
    });
  } catch (error) {
    if (error instanceof FinalTooBigError) {
      await repo.updateDeletion(organizationId, { phase: "rows" });
      return { outcome: "continued", detail: `troppi residui in ${error.message}: si riprende dalle righe` };
    }
    throw error;
  }

  // Dopo il commit: gli eventi del registro vanno subito nel bucket (best effort, il cron ritenta).
  await flushErasureEventsAt(now, opts.storage);

  // Dopo il commit: la riga e' gia' `done`, un errore qui va solo nel log (nessun lastError su una riga chiusa).
  try {
    invalidateEntitlements(organizationId);
    const done = (await repo.getDeletion(organizationId))?.progress as { rows?: Record<string, number> } | null;
    const rowsTotal = Object.values(done?.rows ?? {}).reduce((a, b) => a + b, 0);
    await writePlatformAudit({
      actor: null,
      action: "organization.deleted",
      organizationId,
      entityType: "Organization",
      entityId: organizationId,
      after: { rows: rowsTotal, residues: summary.residues, usersErased: summary.usersErased },
    });
  } catch (error) {
    console.error("[org-deletion] passi dopo il commit non riusciti:", error);
  }
  try {
    await (opts.onFinished ?? notifyDeletionFinished)({ organizationId, organizationName: summary.organizationName, recipients: summary.recipients });
  } catch (error) {
    console.error("[org-deletion] email di fine non inviata:", error);
  }
  return { outcome: "done", detail: "azienda cancellata" };
}
