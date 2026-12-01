import { createReadStream } from "node:fs";
import { mkdir, readdir, rm, stat, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import pkg from "../../../package.json";
import { prisma } from "@/lib/db";
import { OrganizationLockedError } from "@/lib/errors";
import { exportDatabaseUrl } from "@/lib/db/rls-session";
import { withOrganization, withWriteExemption } from "@/lib/organization-context";
import { parsePgUrl } from "@/lib/pg-tools";
import { createStorageProvider } from "@/lib/storage";
import type { StorageProvider } from "@/lib/storage/types";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { ARCHIVE_ORGANIZATION_ID, dumpScratch } from "./export.dump";
import { clearForeignSignatures, collectFileRefs, writeArchiveZip } from "./export.files";
import { buildManifest, ARCHIVE_OWNER_ID } from "./export.manifest";
import { assertDeletionNotStarted, DELETION_STARTED_MESSAGE } from "./export.gate";
import { announceExport } from "./export.notify";
import { assertPersonalColumnsClassified, assertPrivacyCovered, copyOrganizationWithPrivacy } from "./export.privacy";
import * as repo from "./export.repository";
import { applyArchiveRules, findResidue, rewriteIds, rewriteMode } from "./export.rewrite";
import { createScratchDatabase, scratchName, type ScratchDatabase } from "./export.scratch";
import { planTables, type TablePlan } from "./export.tables";
import {
  EXPORT_DEFAULT_MAX_BYTES,
  EXPORT_INTERRUPTED_MESSAGE,
  EXPORT_NOT_STARTED_MESSAGE,
  EXPORT_QUEUED_DEAD_AFTER_MS,
  EXPORT_PHASE_LABELS,
  EXPORT_RETENTION_DAYS,
  EXPORT_STUCK_AFTER_MS,
  type ExportPhase,
  type ExportWarning,
} from "./export.types";

/**
 * Il job dell'esportazione: gira nel processo dell'app, con una promessa
 * staccata dalla richiesta. Le scritture su `ExportJob`, `AuditLog` e
 * `Notification` passano dal client `prisma` dentro `withOrganization` (ruolo
 * `hub_app`, RLS accesa), mai da `platformDb`. Le connessioni `pg` usano
 * `DATABASE_URL_APP` (lettura delle righe dell'azienda, ripiego
 * `DATABASE_URL` come l'app) e `DATABASE_URL_EXPORT` (il database temporaneo).
 *
 * Contratto con B3: con l'azienda `locked` o `suspended` il job funziona lo
 * stesso, perche' scrive solo quelle tre tabelle e lo storage sotto
 * `org/<id>/exports/`.
 */

/** Errore con un messaggio che si puo' mostrare all'utente cosi' com'e'. */
export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportError";
  }
}

export type ExportRunOptions = {
  /** L'azienda del job; senza, si cerca tra le aziende. */
  organizationId?: string;
  /** Lo storage; senza, quello dell'edizione (`createStorageProvider`). */
  storage?: StorageProvider;
};

/** Job in esecuzione in questo processo: la pulizia non ne tocca i temporanei. */
const runningHere = new Set<string>();

const MAX_WARNINGS = 200;

export function exportTmpDir(): string {
  return process.env.HUB_EXPORT_TMP_DIR?.trim() || tmpdir();
}

function maxBytes(): number {
  const n = Number(process.env.HUB_EXPORT_MAX_BYTES);
  return Number.isFinite(n) && n > 0 ? n : EXPORT_DEFAULT_MAX_BYTES;
}

const workDirName = (jobId: string) => `qb-export-${jobId}`;

async function connect(url: string): Promise<pg.Client> {
  const c = parsePgUrl(url);
  const client = new pg.Client({ host: c.host, port: Number(c.port), user: c.user, password: c.password, database: c.database });
  await client.connect();
  return client;
}

function appDatabaseUrl(): string {
  const url = process.env.DATABASE_URL_APP?.trim() || process.env.DATABASE_URL?.trim();
  if (!url) throw new ExportError("Esportazione non configurata: manca la connessione al database.");
  return url;
}

function requireExportUrl(): string {
  const url = exportDatabaseUrl();
  if (!url) throw new ExportError("Esportazione non configurata: manca DATABASE_URL_EXPORT.");
  return url;
}

/** Peso stimato del dump: la dimensione di ogni tabella per la quota di righe dell'azienda. */
async function estimateDumpBytes(appUrl: string, organizationId: string, plan: TablePlan[]): Promise<number> {
  const client = await connect(appUrl);
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
    let total = 0;
    for (const { table, kind } of plan) {
      if (kind !== "organization") continue;
      const q = pg.escapeIdentifier(table);
      const { rows } = await client.query<{ n: string; size: string; tuples: number }>(
        `SELECT (SELECT count(*) FROM ${q}) AS n,
                pg_total_relation_size('${q}'::regclass) AS size,
                (SELECT reltuples FROM pg_class WHERE oid = '${q}'::regclass) AS tuples`,
      );
      const n = Number(rows[0].n);
      const share = n / Math.max(Number(rows[0].tuples), n, 1);
      total += Number(rows[0].size) * share;
    }
    await client.query("ROLLBACK");
    return Math.ceil(total);
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** Controllo del tetto e del disco, prima di partire. */
async function checkRoom(dir: string, appUrl: string, organizationId: string, plan: TablePlan[]): Promise<void> {
  const [attachments, pdfs] = await Promise.all([
    prisma.attachment.aggregate({ _sum: { fileSize: true } }),
    prisma.quotePdf.aggregate({ _sum: { fileSize: true } }),
  ]);
  const files = (attachments._sum.fileSize ?? 0) + (pdfs._sum.fileSize ?? 0);
  const estimate = files + (await estimateDumpBytes(appUrl, organizationId, plan));
  if (estimate > maxBytes()) {
    throw new ExportError(
      `L'azienda è troppo grande per l'esportazione (circa ${Math.ceil(estimate / 1024 ** 3)} GB, il limite è ${Math.floor(maxBytes() / 1024 ** 3)} GB).`,
    );
  }
  const fs = await statfs(dir);
  const free = Number(fs.bavail) * Number(fs.bsize);
  if (free < estimate * 1.2) {
    throw new ExportError(
      `Spazio insufficiente sul server per preparare l'archivio (servono circa ${Math.ceil((estimate * 1.2) / 1024 ** 2)} MB, ce ne sono ${Math.floor(free / 1024 ** 2)}).`,
    );
  }
}

function buildWarnings(input: {
  missing: string[];
  invalid: string[];
  formerMemberAuditEntries?: number;
}): ExportWarning[] {
  const former = input.formerMemberAuditEntries ?? 0;
  const all: ExportWarning[] = [
    ...(former > 0
      ? [
          {
            kind: "former_members",
            message: `${former} ${former === 1 ? "voce" : "voci"} di registro di ex membri senza autore: l'archivio non contiene gli ex membri.`,
          } satisfies ExportWarning,
        ]
      : []),
    ...input.missing.map((key): ExportWarning => ({ kind: "missing_file", key, message: `File non trovato nello storage, non incluso: ${key}` })),
    ...input.invalid.map((key): ExportWarning => ({ kind: "excluded_file", key: path.posix.basename(key), message: `File escluso dall'archivio: ${path.posix.basename(key)}` })),
  ];
  if (all.length <= MAX_WARNINGS) return all;
  return [
    ...all.slice(0, MAX_WARNINGS),
    { kind: "truncated", message: `Altre ${all.length - MAX_WARNINGS} avvertenze non mostrate` },
  ];
}

/** Messaggio da mostrare: quelli del job sono scritti per l'utente, ogni altro errore resta nei log. */
function userMessage(error: unknown, phase: ExportPhase | null): string {
  if (error instanceof ExportError) return error.message;
  const where = phase ? ` durante la fase "${EXPORT_PHASE_LABELS[phase]}"` : "";
  return `Errore imprevisto${where}: l'archivio non è stato creato. Riprova tra poco; se si ripete, contatta l'assistenza.`;
}

async function resolveOrganizationId(jobId: string, given?: string): Promise<string | null> {
  if (given) return given;
  for (const id of await repo.listOrganizationIds()) {
    if (await withOrganization(id, () => repo.findById(jobId))) return id;
  }
  return null;
}

/**
 * Esegue il job `jobId`: una funzione lineare, un `try/finally` che libera il
 * database temporaneo, le connessioni e i file temporanei. Non lancia per un
 * guasto dell'esportazione: lo scrive nella riga (`failed`), nell'audit e nella
 * notifica.
 */
export async function runExportJob(jobId: string, opts: ExportRunOptions = {}): Promise<void> {
  const organizationId = await resolveOrganizationId(jobId, opts.organizationId);
  if (!organizationId) return;
  // Esente dalla guardia di blocco (non dalla cancellazione): il job gira anche a prova finita.
  await withOrganization(organizationId, () =>
    withWriteExemption("exports", async () => {
      // Il cancello della Partenza: se e' passata mentre il job aspettava, il job si chiude senza partire.
      try {
        await assertDeletionNotStarted(organizationId);
      } catch (error) {
        if (!(error instanceof OrganizationLockedError)) throw error;
        console.error(`[export] job ${jobId} fermato: cancellazione dell'azienda iniziata`);
        const queued = await safely(() => repo.findById(jobId));
        if (queued?.status === "queued") {
          await safely(() => repo.update(jobId, { status: "failed", error: DELETION_STARTED_MESSAGE, finishedAt: new Date() }));
        }
        return;
      }
      await execute(jobId, opts);
    }),
  );
}

/** Un passo di chiusura che non deve far perdere gli altri. */
async function safely<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (error) {
    console.error("[export] passo di chiusura fallito:", error);
    return null;
  }
}

async function execute(jobId: string, opts: ExportRunOptions): Promise<void> {
  const job = await repo.findById(jobId);
  if (!job || job.status !== "queued") return;

  runningHere.add(jobId);
  const workDir = path.join(exportTmpDir(), workDirName(jobId));
  const clients: pg.Client[] = [];
  let scratch: ScratchDatabase | null = null;
  let phase: ExportPhase | null = null;
  let storage: StorageProvider | null = null;
  let uploadedKey: string | null = null;
  const enter = async (next: ExportPhase) => {
    phase = next;
    await repo.update(jobId, { phase: next });
  };

  try {
    await repo.update(jobId, { status: "running", startedAt: new Date(), phase: "schema" });
    phase = "schema";
    const exportUrl = requireExportUrl();
    const appUrl = appDatabaseUrl();
    storage = opts.storage ?? createStorageProvider();
    const org = job.organizationId;
    const exporterId = job.requestedById;

    await mkdir(workDir, { recursive: true });
    const catalog = await connect(exportUrl);
    clients.push(catalog);
    const plan = await planTables(catalog);
    // Le guardie dei registri girano a ogni esportazione: una tabella privata o una colonna personale nuova non esce in silenzio.
    await assertPrivacyCovered(catalog);
    await assertPersonalColumnsClassified(catalog);
    await checkRoom(exportTmpDir(), appUrl, org, plan);
    scratch = await createScratchDatabase({ exportUrl, jobId });
    const scratchClient = await connect(scratch.url);
    clients.push(scratchClient);

    await enter("rows");
    const copy = await copyOrganizationWithPrivacy({ appUrl, scratch, organizationId: org, plan, exporterId });
    await repo.update(jobId, { exclusions: copy.exclusions, tableCounts: copy.copied });
    await clearForeignSignatures(scratchClient, org);
    // Le chiavi dello storage si leggono ora: dopo la riscrittura non sono piu' quelle vere.
    const refs = await collectFileRefs(scratchClient, exporterId);

    await enter("rewrite");
    await rewriteIds(scratchClient, {
      oldOrganizationId: org,
      newOrganizationId: ARCHIVE_ORGANIZATION_ID,
      oldOwnerId: exporterId,
      newOwnerId: ARCHIVE_OWNER_ID,
    });
    await applyArchiveRules(scratchClient, ARCHIVE_OWNER_ID);
    // Si cerca solo cio' che la riscrittura ha davvero cambiato: un id che resta uguale
    // (`default-organization`, `local-owner`) e' ancora li' per forza.
    const needles = (
      [
        [org, ARCHIVE_ORGANIZATION_ID],
        [exporterId, ARCHIVE_OWNER_ID],
      ] as const
    )
      .filter(([from, to]) => from !== to)
      .map(([from]) => ({ id: from, mode: rewriteMode(from) }));
    const residue = await findResidue(scratchClient, needles);
    if (residue.length > 0) {
      // L'elenco delle colonne e' per i log, non per l'utente.
      console.error("[export] residui degli id originali nel temporaneo:", JSON.stringify(residue));
      throw new ExportError(
        "L'archivio contiene ancora riferimenti all'azienda originale: l'esportazione è stata fermata per sicurezza.",
      );
    }
    await scratchClient.end();
    clients.splice(clients.indexOf(scratchClient), 1);

    await enter("dump");
    const dumpPath = path.join(workDir, "dump.backup");
    const facts = await dumpScratch(scratch, dumpPath);

    await enter("files");
    const manifest = buildManifest({ appVersion: pkg.version, ...facts, createdAt: new Date() });
    const zipPath = path.join(workDir, "archivio.zip");
    const written = await writeArchiveZip({
      target: zipPath,
      manifest,
      dumpPath,
      refs,
      storage,
      oldOrgId: org,
      owner: { oldId: exporterId, newId: ARCHIVE_OWNER_ID },
    });
    const warnings = buildWarnings({ missing: written.missing, invalid: written.invalid, formerMemberAuditEntries: copy.formerMemberAuditEntries });

    await enter("upload");
    const key = `org/${org}/exports/${jobId}.zip`;
    await storage.putStream(key, createReadStream(zipPath), "application/zip");
    uploadedKey = key;
    const archiveSize = BigInt((await stat(zipPath)).size);

    const finished = new Date();
    const done = await repo.update(jobId, {
      status: "ready",
      phase: null,
      archiveKey: key,
      archiveSize,
      fileCount: written.files,
      warnings: warnings as unknown as object[],
      expiresAt: new Date(finished.getTime() + EXPORT_RETENTION_DAYS * 24 * 60 * 60 * 1000),
      finishedAt: finished,
      error: null,
    });
    await safely(() =>
      writeAuditLog({ userId: exporterId, action: "organization.export.completed", entityType: "ExportJob", entityId: jobId }),
    );
    await safely(() => announceExport(done, "ready"));
  } catch (error) {
    console.error(`[export] job ${jobId} fallito (fase ${phase ?? "-"}):`, error);
    if (uploadedKey && storage) await storage.delete(uploadedKey).catch(() => undefined);
    const message = userMessage(error, phase);
    const failed = await safely(() => repo.update(jobId, { status: "failed", error: message, finishedAt: new Date() }));
    await safely(() =>
      writeAuditLog({ userId: job.requestedById, action: "organization.export.failed", entityType: "ExportJob", entityId: jobId }),
    );
    if (failed) await safely(() => announceExport(failed, "failed"));
  } finally {
    for (const c of clients) await c.end().catch(() => undefined);
    if (scratch) await scratch.drop().catch((e) => console.error("[export] drop del temporaneo fallito:", e));
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    runningHere.delete(jobId);
  }
}

export type CleanupResult = { droppedDatabases: number; expiredJobs: number; failedJobs: number };

export type CleanupOptions = {
  /**
   * Limita la pulizia ai job (e ai database e cartelle temporanei) di questa
   * azienda: e' la pulizia prima di una nuova richiesta, che non tocca le altre
   * aziende. Senza, lavora su tutte.
   */
  organizationId?: string;
  /** All'avvio del processo nessun job puo' essere in corso: tutti gli attivi sono interrotti. */
  onStartup?: boolean;
  storage?: StorageProvider;
  now?: Date;
};

/**
 * Pulizia: `running` fermi da oltre 2 ore e `queued` mai partiti (oltre 10
 * minuti) segnati `failed`, archivi scaduti cancellati dallo storage e segnati
 * `expired`, database `hub_export_*` e cartelle temporanee senza un job attivo.
 *
 * Due usi. Prima di ogni richiesta, con `organizationId`: solo i job di quella
 * azienda. All'avvio, senza: tutte le aziende, e tutti gli attivi sono
 * interrotti. Quest'ultima e' la forma a cui B3 attacchera' la rotta cron
 * interna.
 *
 * Limite: "all'avvio tutti gli attivi sono interrotti" vale con una sola istanza
 * dell'app. Con piu' istanze (per esempio con k3s) l'avvio di una chiuderebbe i
 * job dell'altra: andra' sostituito con un segnale di vita del job.
 */
export async function cleanupExports(opts: CleanupOptions = {}): Promise<CleanupResult> {
  const now = opts.now ?? new Date();
  const result: CleanupResult = { droppedDatabases: 0, expiredJobs: 0, failedJobs: 0 };
  const activeIds = new Set<string>(runningHere);
  /** Con `organizationId`: gli id dei job di quell'azienda, i soli database e cartelle che si possono toccare. */
  const ownIds = new Set<string>();
  let storage: StorageProvider | null = opts.storage ?? null;

  const organizationIds = opts.organizationId ? [opts.organizationId] : await repo.listOrganizationIds();
  for (const organizationId of organizationIds) {
    await withOrganization(organizationId, async () => {
      if (opts.organizationId) for (const id of await repo.listIds()) ownIds.add(id);
      const stale = await repo.listStale(
        new Date(now.getTime() - EXPORT_STUCK_AFTER_MS),
        new Date(now.getTime() - EXPORT_QUEUED_DEAD_AFTER_MS),
        opts.onStartup === true,
      );
      for (const job of stale) {
        if (runningHere.has(job.id)) continue;
        const message = job.status === "queued" && !opts.onStartup ? EXPORT_NOT_STARTED_MESSAGE : EXPORT_INTERRUPTED_MESSAGE;
        const failed = await safely(() => repo.update(job.id, { status: "failed", error: message, finishedAt: now }));
        if (!failed) continue;
        result.failedJobs += 1;
        // Un job morto tra il caricamento e `ready` lascia lo zip in `exports/`: la chiave e' deterministica.
        try {
          storage ??= createStorageProvider();
          await storage.delete(`org/${organizationId}/exports/${job.id}.zip`);
        } catch {
          // Non c'era, o lo storage non risponde: la pulizia dell'archivio non blocca quella del job.
        }
        await safely(() =>
          writeAuditLog({ userId: job.requestedById, action: "organization.export.failed", entityType: "ExportJob", entityId: job.id }),
        );
        await safely(() => announceExport(failed, "failed"));
      }
      for (const job of await repo.listActive()) activeIds.add(job.id);

      for (const job of await repo.listExpired(now)) {
        if (!job.archiveKey) continue;
        try {
          storage ??= createStorageProvider();
          await storage.delete(job.archiveKey);
          await repo.update(job.id, { status: "expired", archiveKey: null });
          result.expiredJobs += 1;
        } catch (error) {
          // Resta `ready`: la prossima pulizia riprova.
          console.error(`[export] archivio scaduto non cancellato (${job.id}):`, error);
        }
      }
    });
  }

  // Un database o una cartella e' di questa pulizia se vale per tutte le aziende o se e' di un job dell'azienda.
  const ownScratch = new Set([...ownIds].map(scratchName));
  const ownDirs = new Set([...ownIds].map(workDirName));
  const keep = new Set([...activeIds].map(scratchName));
  const keepDirs = new Set([...activeIds].map(workDirName));

  const exportUrl = exportDatabaseUrl();
  if (exportUrl) {
    const admin = await connect(exportUrl);
    try {
      const { rows } = await admin.query<{ datname: string }>(
        `SELECT datname FROM pg_database WHERE datname LIKE 'hub\\_export\\_%'`,
      );
      for (const { datname } of rows) {
        if (keep.has(datname)) continue;
        if (opts.organizationId && !ownScratch.has(datname)) continue;
        try {
          await admin.query(`DROP DATABASE IF EXISTS ${pg.escapeIdentifier(datname)} WITH (FORCE)`);
          result.droppedDatabases += 1;
        } catch (error) {
          // Un database che hub_export non puo' togliere non ferma la pulizia degli altri.
          console.error(`[export] database ${datname} non rimosso:`, error);
        }
      }
    } finally {
      await admin.end().catch(() => undefined);
    }
  }

  const dir = exportTmpDir();
  const entries = await readdir(dir).catch(() => [] as string[]);
  for (const name of entries) {
    if (!name.startsWith("qb-export-") || keepDirs.has(name)) continue;
    if (opts.organizationId && !ownDirs.has(name)) continue;
    await rm(path.join(dir, name), { recursive: true, force: true }).catch(() => undefined);
  }
  return result;
}
