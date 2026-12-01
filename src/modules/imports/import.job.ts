import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { exportDatabaseUrl } from "@/lib/db/rls-session";
import { withOrganization, withWriteExemption } from "@/lib/organization-context";
import { prisma } from "@/lib/db";
import { assertOrganizationEmpty } from "./import.empty";
import { createStorageProvider } from "@/lib/storage";
import type { StorageProvider } from "@/lib/storage/types";
import { connect, q } from "@/modules/exports/export.scratch";
import { downloadArchive, importTmpRoot, openArchive } from "./import.archive";
import { assertFitsTier, checkManifest, countTables, findExistingIds, storageBytesOf } from "./import.checks";
import { listMigrations } from "./import.migrations";
import * as repo from "./import.repository";
import { IMPORT_ERROR_MESSAGES } from "./import.schema";
import { buildScratchSchema, createImportScratch, dropImportScratch, loadDumpData, maxExpandedBytes, scratchDatabaseName, upgradeScratch, verifySchema, type ImportScratch } from "./import.scratch";
import { ImportError, type ImportErrorCode } from "./import.types";
import { importIntoOrganization } from "./import.copy";
import { mapKey, planFiles, referencedKeys } from "./import.files";
import { attachmentSizeWarnings, finishImportStorage, removeImportedFiles, uploadArchiveFiles } from "./import.upload";
import { publishTopic, userTopic } from "@/lib/collab/publish";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { insertMany } from "@/modules/notifications/notification.repository";
import { recordPlatformAudit } from "@/modules/platform/platform-audit";

/**
 * Il job dell'importazione: `controllo`, `ripristino`, `schema`, `verifica`, `file`, `copia`, `chiusura`.
 * Le scritture sul job passano da `withOrganization` + `withWriteExemption("import")`: dal `running` in poi la
 * guardia blocca le scritture di dominio dell'azienda, ma non quelle del job.
 */
export type ImportPhase = "controllo" | "ripristino" | "schema" | "verifica" | "file" | "copia" | "chiusura";

export type ImportRunOptions = {
  storage?: StorageProvider;
  /** Solo per i test: dopo `verifica` il job resta `running` e si ferma. */
  stopAfterChecks?: boolean;
  /** Solo per i test: fa fallire il job all'ingresso della fase indicata. */
  failAt?: ImportPhase;
  /** Solo per i test: chiamato dopo che la fase e' stata scritta sul job. */
  onPhase?: (phase: ImportPhase) => void | Promise<void>;
};

const UPLOAD_STALE_MS = 24 * 60 * 60 * 1000;
const QUEUED_STALE_MS = 15 * 60 * 1000;
const WORK_DIR_STALE_MS = 60 * 60 * 1000;
const RUNNING_STALE_MS = 60 * 60 * 1000;

/** Job in esecuzione in questo processo: la pulizia non ne tocca database e cartelle. */
const runningHere = new Set<string>();

const workDir = (jobId: string) => path.join(importTmpRoot(), jobId);

/** L'owner dell'archivio: quello del manifest se c'e' nel temporaneo, altrimenti il primo owner, altrimenti `local-owner`. */
async function archiveOwnerId(scratchUrl: string, manifestOwner: string | null): Promise<string> {
  const c = await connect(scratchUrl);
  try {
    if (manifestOwner) {
      const r = await c.query(`SELECT 1 FROM public.${q("User")} WHERE id = $1`, [manifestOwner]);
      if (r.rowCount) return manifestOwner;
    }
    const r = await c.query<{ userId: string }>(
      `SELECT "userId" FROM public.${q("Membership")} WHERE role = 'owner' ORDER BY "userId" LIMIT 1`,
    );
    return r.rows[0]?.userId ?? "local-owner";
  } finally {
    await c.end().catch(() => undefined);
  }
}

export async function runImportJob(jobId: string, opts: ImportRunOptions = {}): Promise<void> {
  const row = await repo.platformFindJob(jobId);
  if (!row) return;
  const organizationId = row.organizationId;
  const inJob = <T>(fn: () => Promise<T>) => withOrganization(organizationId, () => withWriteExemption("import", fn));

  const claimed = await inJob(() => repo.claimQueued(jobId, "controllo"));
  repo.invalidateRunningImport(organizationId);
  if (!claimed) return;
  runningHere.add(jobId);
  let recheckStorage: StorageProvider | null = null;
  let scratch: ImportScratch | null = null;
  let storage: StorageProvider | null = null;
  let filesStarted = false;
  const dir = workDir(jobId);
  const injected = () => new ImportError("corrupt", "Fallimento iniettato dal test");
  const enter = async (phase: ImportPhase, patch: repo.ImportJobPatch = {}) => {
    await inJob(() => repo.update(jobId, { phase, ...patch }));
    await opts.onPhase?.(phase);
    if (opts.failAt === phase) throw injected();
  };
  try {
    if (!row.archiveKey || row.archiveSize === null) throw new ImportError("corrupt", IMPORT_ERROR_MESSAGES.corrupt);
    storage = opts.storage ?? createStorageProvider();
    recheckStorage = storage;
    // Il job e' `running` (scritture bloccate): ricontrollo che l'azienda sia ancora vuota, DB e storage.
    await inJob(() => assertOrganizationEmpty(prisma, organizationId, recheckStorage!));
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });

    // controllo
    await opts.onPhase?.("controllo");
    if (opts.failAt === "controllo") throw injected();
    const archivePath = await downloadArchive(storage, row.archiveKey, dir, Number(row.archiveSize));
    const { manifest: rawManifest, dumpPath, fileEntries } = await openArchive(archivePath);
    const manifest = checkManifest(rawManifest, { migrations: await listMigrations() });
    await enter("ripristino", { sourceEdition: manifest.edition, sourceMigration: manifest.lastMigration });

    // ripristino
    scratch = await createImportScratch(jobId);
    await buildScratchSchema(scratch, manifest.lastMigration, await listMigrations());
    await loadDumpData(scratch, dumpPath, { maxBytes: maxExpandedBytes(Number(row.archiveSize)) });
    await enter("schema");

    // schema
    await upgradeScratch(scratch, await listMigrations());
    await verifySchema(scratch);
    await enter("verifica");

    // verifica
    const tableCounts = await countTables(scratch.url);
    const storageBytes = await storageBytesOf(scratch.url);
    await assertFitsTier(storageBytes, organizationId);
    const ownerArchiveId = await archiveOwnerId(scratch.url, manifest.ownerId);
    await findExistingIds(scratch.url, { ownerId: ownerArchiveId });
    await inJob(() => repo.update(jobId, { tableCounts, storageBytes: BigInt(storageBytes) }));

    if (opts.stopAfterChecks) return;

    // file
    filesStarted = true;
    await enter("file");
    const plan = planFiles({
      fileEntries,
      referenced: await referencedKeys(scratch, ownerArchiveId),
      edition: manifest.edition,
      newOrgId: organizationId,
    });
    // Le chiavi si scrivono PRIMA di caricare: un crash a meta' upload sa cosa togliere.
    await inJob(() => repo.update(jobId, { uploadedKeys: plan.files.map((f) => f.mappedKey) }));
    await uploadArchiveFiles(storage, archivePath, plan.files);
    const warnings = [...plan.warnings, ...(await attachmentSizeWarnings(scratch.url, plan.files))];
    await inJob(() => repo.update(jobId, { fileCount: plan.files.length }));

    // copia
    await enter("copia");
    const result = await importIntoOrganization({
      organizationId,
      jobId,
      realUserId: row.requestedById,
      scratchUrl: scratch.url,
      manifest,
      mapStorageKey: (k) => mapKey(k, organizationId),
      storageBackend: storage.backend,
    });
    warnings.push(...result.warnings);

    // chiusura
    await enter("chiusura");
    await closeAsDone({
      jobId, row, storage, finish: { tableCounts: result.counts, fileCount: plan.files.length, warnings },
    });
  } catch (error) {
    let code: ImportErrorCode = "corrupt";
    if (error instanceof ImportError) code = error.importCode;
    else console.error(`[import] job ${jobId} fallito:`, error);
    // Dopo il commit della copia (committedAt) i file importati non si toccano piu': il job si chiude `done`.
    // Se la lettura fallisce non si sa se c'e' stato il commit: niente si scarta, il job resta `running` per il recupero del cron.
    let committed: boolean;
    try {
      committed = (await repo.platformFindJob(jobId))?.committedAt != null;
    } catch (readError) {
      console.error(`[import] job ${jobId}: stato del commit non leggibile, lo recupera il cron:`, readError);
      return;
    }
    if (committed && storage) {
      await closeAsDone({ jobId, row, storage });
      return;
    }
    let cleanupPending = false;
    if (filesStarted && storage) {
      const discarded = await discardJobFiles(jobId, organizationId, storage);
      if (discarded === "committed") {
        await closeAsDone({ jobId, row, storage });
        return;
      }
      cleanupPending = discarded === "failed";
    }
    await inJob(() => repo.transition(jobId, ["running", "queued"], { status: "failed", error: code, finishedAt: new Date(), ...(cleanupPending ? { cleanupPending: true } : {}) }, { notCommitted: true })).catch((e) =>
      console.error(`[import] stato del job ${jobId} non scritto:`, e),
    );
    await safely(() =>
      inJob(() => writeAuditLog({ userId: row.requestedById, action: "organization.import.failed", entityType: "ImportJob", entityId: jobId, after: { code } })),
    );
  } finally {
    runningHere.delete(jobId);
    if (scratch) await dropImportScratch(scratch.name).catch((e) => console.error("[import] database temporaneo non tolto:", e));
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    repo.invalidateRunningImport(organizationId);
  }
}

type DoneRow = { organizationId: string; requestedById: string; archiveKey: string | null };

/**
 * Chiude un job con la copia confermata: `done` (questo passo non deve fallire per colpa del resto) e poi i passi
 * di chiusura, tutti al meglio: audit, notifica, archivio caricato.
 */
async function closeAsDone(opts: {
  jobId: string;
  row: DoneRow;
  storage: StorageProvider;
  finish?: { tableCounts: Record<string, number>; fileCount: number; warnings: string[] };
  now?: Date;
}): Promise<void> {
  const { jobId, row, storage, finish } = opts;
  const organizationId = row.organizationId;
  const inJob = <T>(fn: () => Promise<T>) => withOrganization(organizationId, () => withWriteExemption("import", fn));
  await inJob(() =>
    repo.update(jobId, { status: "done", finishedAt: opts.now ?? new Date(), ...(finish ?? {}), error: null }),
  );
  finishImportStorage(organizationId);
  repo.invalidateRunningImport(organizationId);
  const counts = finish
    ? { rows: Object.values(finish.tableCounts).reduce((a, b) => a + b, 0), files: finish.fileCount, warnings: finish.warnings.length }
    : {};
  await safely(() =>
    inJob(() =>
      writeAuditLog({ userId: row.requestedById, action: "organization.import.completed", entityType: "ImportJob", entityId: jobId, after: counts }),
    ),
  );
  await safely(() =>
    recordPlatformAudit({ actor: null, action: "organization.import.completed", organizationId, entityType: "ImportJob", entityId: jobId, after: counts }),
  );
  await safely(async () => {
    const inserted = await withOrganization(organizationId, () =>
      insertMany([
        {
          userId: row.requestedById,
          type: "import_done",
          actorId: null,
          title: "Importazione completata",
          snippet: null,
          url: "/dashboard/impostazioni",
          entityType: "ImportJob",
          entityId: jobId,
        },
      ]),
    );
    await Promise.all(inserted.map((userId) => publishTopic(userTopic(userId))));
  });
  if (row.archiveKey) {
    const key = row.archiveKey;
    await safely(() => storage.delete(key));
  }
}

/**
 * Toglie i file che il job ha caricato (solo `uploadedKeys`). `failed` se la rimozione e' fallita (il job resta con `cleanupPending`);
 * `committed` se il job ha `committedAt`: non si toglie nulla.
 */
async function discardJobFiles(jobId: string, organizationId: string, storage: StorageProvider): Promise<"ok" | "failed" | "committed"> {
  try {
    const job = await repo.platformFindJob(jobId);
    if (!job || job.committedAt) return "committed";
    const keys = repo.keysOfJob(job?.uploadedKeys);
    if (keys.length) await removeImportedFiles(storage, organizationId, keys);
    await withOrganization(organizationId, () => withWriteExemption("import", () => repo.update(jobId, { uploadedKeys: [] })));
    return "ok";
  } catch (error) {
    console.error(`[import] file importati non tolti (${jobId}):`, error);
    return "failed";
  } finally {
    finishImportStorage(organizationId);
  }
}

async function safely<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (error) {
    console.error("[import] passo di chiusura non riuscito:", error instanceof Error ? error.name : error);
    return null;
  }
}

/** Upload `uploading` oltre le 24 ore: multiparte abortito e job `aborted`. Usata da `cleanupImports` e dal cron. */
async function abortStaleUploads(now: Date, opts: ImportCleanupOptions): Promise<number> {
  let aborted = 0;
  const stale = await repo.platformListStaleUploads(new Date(now.getTime() - UPLOAD_STALE_MS), opts.organizationId);
  for (const job of stale) {
    try {
      if (job.archiveKey && job.uploadId) {
        opts.storage ??= createStorageProvider();
        await opts.storage.abortMultipart(job.archiveKey, job.uploadId);
      }
      await withOrganization(job.organizationId, () => withWriteExemption("import", () => repo.update(job.id, { status: "aborted", finishedAt: now })));
      aborted += 1;
    } catch (error) {
      console.error(`[import] upload scaduto non abortito (${job.id}):`, error);
    }
  }
  return aborted;
}

export type ExpireImportsResult = { abortedUploads: number; expiredArchives: number };

/**
 * Passo del cron: upload `uploading` oltre le 24 ore -> `aborted`; archivio di un job `failed`/`aborted` oltre le 24 ore ->
 * archivio tolto e job `expired`. I job `done` restano come storico; se l'archivio non era stato tolto alla chiusura (delete fallita) si toglie qui e `archiveKey` si azzera. Non tocca job in corso.
 */
export async function expireImports(now: Date = new Date(), opts: { storage?: StorageProvider } = {}): Promise<ExpireImportsResult> {
  const o: ImportCleanupOptions = { now, storage: opts.storage };
  const abortedUploads = await abortStaleUploads(now, o);
  let expiredArchives = 0;
  const old = await repo.platformListExpirableArchives(new Date(now.getTime() - UPLOAD_STALE_MS));
  for (const job of old) {
    try {
      o.storage ??= createStorageProvider();
      await o.storage.delete(job.archiveKey);
      await withOrganization(job.organizationId, () => withWriteExemption("import", () => repo.update(job.id, { status: "expired" })));
      expiredArchives += 1;
    } catch (error) {
      console.error(`[import] archivio scaduto non tolto (${job.id}):`, error);
    }
  }
  // Job `done` con l'archivio ancora indicato (la delete alla chiusura era fallita): si toglie e si azzera la chiave.
  for (const job of await repo.platformListDoneWithArchive()) {
    try {
      o.storage ??= createStorageProvider();
      await o.storage.delete(job.archiveKey);
      await withOrganization(job.organizationId, () => withWriteExemption("import", () => repo.update(job.id, { archiveKey: null })));
    } catch (error) {
      console.error(`[import] archivio del job concluso non tolto (${job.id}):`, error);
    }
  }
  // Job `queued` da oltre 15 minuti: mai presi in carico (il lancio e' fallito).
  for (const job of await repo.platformListStaleQueued(new Date(now.getTime() - QUEUED_STALE_MS))) {
    if (runningHere.has(job.id)) continue;
    try {
      const keys = repo.keysOfJob(job.uploadedKeys);
      let cleanupPending = false;
      if (keys.length) {
        o.storage ??= createStorageProvider();
        cleanupPending = (await discardJobFiles(job.id, job.organizationId, o.storage)) === "failed";
      }
      await withOrganization(job.organizationId, () => withWriteExemption("import", () => repo.transition(job.id, ["queued"], { status: "failed", error: "interrupted", finishedAt: now, ...(cleanupPending ? { cleanupPending: true } : {}) }, { notCommitted: true })));
      repo.invalidateRunningImport(job.organizationId);
    } catch (error) {
      console.error(`[import] job in coda non chiuso (${job.id}):`, error);
    }
  }
  // Job `running` che questo processo non esegue: con commit si chiudono `done` (file intatti), fermi da oltre 60 minuti `interrupted`.
  for (const job of await repo.platformListCommittedRunning()) {
    if (runningHere.has(job.id)) continue;
    try {
      o.storage ??= createStorageProvider();
      await closeAsDone({ jobId: job.id, row: job, storage: o.storage, now });
    } catch (error) {
      console.error(`[import] job con commit non chiuso (${job.id}):`, error);
    }
  }
  for (const job of await repo.platformListStuckRunning(new Date(now.getTime() - RUNNING_STALE_MS))) {
    if (runningHere.has(job.id)) continue;
    try {
      o.storage ??= createStorageProvider();
      const discarded = await discardJobFiles(job.id, job.organizationId, o.storage);
      if (discarded === "committed") continue;
      await withOrganization(job.organizationId, () => withWriteExemption("import", () => repo.transition(job.id, ["running"], { status: "failed", error: "interrupted", finishedAt: now, ...(discarded === "failed" ? { cleanupPending: true } : {}) }, { notCommitted: true })));
      repo.invalidateRunningImport(job.organizationId);
    } catch (error) {
      console.error(`[import] job fermo non chiuso (${job.id}):`, error);
    }
  }
  // File di job falliti rimasti (storage giu' alla pulizia): si riprova, e il flag cade solo a rimozione riuscita.
  for (const job of await repo.platformListCleanupPending()) {
    try {
      o.storage ??= createStorageProvider();
      await removeImportedFiles(o.storage, job.organizationId, repo.keysOfJob(job.uploadedKeys));
      await withOrganization(job.organizationId, () => withWriteExemption("import", () => repo.update(job.id, { cleanupPending: false, uploadedKeys: [] })));
      finishImportStorage(job.organizationId);
    } catch (error) {
      console.error(`[import] file importati ancora da togliere (${job.id}):`, error);
    }
  }
  return { abortedUploads, expiredArchives };
}

export type ImportCleanupOptions = { organizationId?: string; now?: Date; storage?: StorageProvider };
export type ImportCleanupResult = { interruptedJobs: number; abortedUploads: number; droppedDatabases: number };

/**
 * Pulizia: job `running` (di un processo morto) e `queued` (rimasti da un riavvio, senza rilancio automatico) -> `failed` con `interrupted`; database `hub_import_*` senza job
 * attivo tolti; cartelle di lavoro vecchie rimosse; upload `uploading` oltre le 24 ore abortiti. Come per
 * l'esportazione, all'avvio vale con una sola istanza dell'app. Dei file si tolgono solo quelli del job (`uploadedKeys`); un job con `committedAt` si chiude `done`. L'archivio caricato resta 24 ore solo per l'assistenza e la diagnosi: un nuovo tentativo e' un nuovo caricamento, non riusa l'archivio.
 */
export async function cleanupImports(opts: ImportCleanupOptions = {}): Promise<ImportCleanupResult> {
  const now = opts.now ?? new Date();
  const result: ImportCleanupResult = { interruptedJobs: 0, abortedUploads: 0, droppedDatabases: 0 };
  const run = <T>(organizationId: string, fn: () => Promise<T>) => withOrganization(organizationId, () => withWriteExemption("import", fn));

  const running = await repo.platformListRunning(opts.organizationId);
  for (const job of running) {
    if (runningHere.has(job.id)) continue;
    // Un job che non si chiude non ferma gli altri.
    try {
      opts.storage ??= createStorageProvider();
      const full = await repo.platformFindJob(job.id);
      if (full?.committedAt) {
        // Copia confermata prima della morte del processo: il job e' riuscito, i file non si toccano.
        await closeAsDone({ jobId: job.id, row: full, storage: opts.storage, now });
        result.interruptedJobs += 1;
        continue;
      }
      const discarded = await discardJobFiles(job.id, job.organizationId, opts.storage);
      if (discarded === "committed") continue;
      await run(job.organizationId, () => repo.transition(job.id, ["running", "queued"], { status: "failed", error: "interrupted", finishedAt: now, ...(discarded === "failed" ? { cleanupPending: true } : {}) }, { notCommitted: true }));
      repo.invalidateRunningImport(job.organizationId);
      result.interruptedJobs += 1;
    } catch (error) {
      console.error(`[import] job non ripulito (${job.id}):`, error);
    }
  }

  result.abortedUploads = await abortStaleUploads(now, opts);

  // Attivi: in coda o in corso (anche in questo processo). Con `organizationId` si toccano solo i database di quell'azienda.
  const active = await repo.platformActiveIds();
  const activeIds = new Set([...active, ...runningHere]);
  const keep = new Set([...activeIds].map(scratchDatabaseName));
  let own: Set<string> | null = null;
  if (opts.organizationId) {
    const mine = await repo.platformJobIdsOf(opts.organizationId);
    own = new Set(mine.map(scratchDatabaseName));
  }
  const exportUrl = exportDatabaseUrl();
  if (exportUrl) {
    const admin = await connect(exportUrl);
    try {
      const { rows } = await admin.query<{ datname: string }>(`SELECT datname FROM pg_database WHERE datname LIKE 'hub\\_import\\_%'`);
      for (const { datname } of rows) {
        if (keep.has(datname) || (own && !own.has(datname))) continue;
        try {
          await dropImportScratch(datname);
          result.droppedDatabases += 1;
        } catch (error) {
          console.error(`[import] database ${datname} non rimosso:`, error);
        }
      }
    } finally {
      await admin.end().catch(() => undefined);
    }
  }

  if (!opts.organizationId) {
    const root = importTmpRoot();
    for (const name of await readdir(root).catch(() => [] as string[])) {
      if (activeIds.has(name)) continue;
      const mtime = await stat(path.join(root, name)).then((s) => s.mtimeMs).catch(() => null);
      if (mtime !== null && now.getTime() - mtime < WORK_DIR_STALE_MS) continue;
      await rm(path.join(root, name), { recursive: true, force: true }).catch(() => undefined);
    }
  }
  return result;
}
