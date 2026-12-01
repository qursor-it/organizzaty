import { Readable } from "node:stream";
import type { ExportJob } from "@/generated/prisma/client";
import { ConflictError, GoneError, NotFoundError, ValidationError } from "@/lib/errors";
import { exportDatabaseUrl } from "@/lib/db/rls-session";
import { currentOrganizationId, withWriteExemption } from "@/lib/organization-context";
import { type AuthUser, requirePermission } from "@/lib/permissions";
import { auditActor, writeAuditLog } from "@/modules/audit/audit.service";
import { createStorageProvider } from "@/lib/storage";
import { assertDeletionNotStarted, DELETION_STARTED_MESSAGE } from "./export.gate";
import { canExportOrganization, requireSessionActor } from "./export.permissions";
import * as repo from "./export.repository";
import { cleanupExports, runExportJob } from "./export.job";
import type { ExportJobView, ExportWarning } from "./export.types";

/** Solo i conteggi per classe: mai tabelle, id o contenuti. */
function readExclusions(value: unknown): ExportJobView["exclusions"] {
  if (typeof value !== "object" || value === null) return null;
  const v = value as { total?: unknown; byClass?: { A?: unknown; B?: unknown } };
  if (typeof v.total !== "number" || typeof v.byClass?.A !== "number" || typeof v.byClass?.B !== "number") return null;
  return { total: v.total, byClass: { A: v.byClass.A, B: v.byClass.B } };
}

/**
 * Un file escluso ha una chiave di storage che puo' portare l'id di un'altra
 * azienda (`org/<altra>/...`): alla vista esce solo il nome del file. Il job
 * lo scrive gia' ridotto; qui si ripete per le righe scritte prima.
 */
function readWarnings(value: unknown): ExportWarning[] {
  if (!Array.isArray(value)) return [];
  return (value as ExportWarning[]).map((w) =>
    w.kind === "excluded_file" && typeof w.key === "string" ? { ...w, key: w.key.split("/").pop() } : w,
  );
}

function toView(job: ExportJob): ExportJobView {
  return {
    id: job.id,
    status: job.status,
    phase: job.phase,
    archiveSize: job.archiveSize === null ? null : Number(job.archiveSize),
    fileCount: job.fileCount,
    warnings: readWarnings(job.warnings),
    expiresAt: job.expiresAt,
    error: job.error,
    exclusions: readExclusions(job.exclusions),
  };
}

/**
 * Chiede l'esportazione dell'azienda dell'utente. Se ce n'e' una attiva
 * (`queued` o `running`) ritorna quella; altrimenti crea la riga, scrive
 * l'audit e avvia il job SENZA attenderlo: la richiesta torna subito e la UI
 * legge l'avanzamento con `getLatestExport`.
 */
export function requestOrganizationExport(actor: AuthUser): Promise<ExportJobView> {
  // Esente dalla guardia di blocco: con la prova finita l'esportazione e' proprio cio' che resta.
  return withWriteExemption("exports", () => requestOrganizationExportUnguarded(actor));
}

async function requestOrganizationExportUnguarded(actor: AuthUser): Promise<ExportJobView> {
  requireSessionActor(actor);
  requirePermission(canExportOrganization(actor), "Solo l'owner può esportare l'azienda");
  if (!exportDatabaseUrl()) {
    // Nessuna riga creata: niente job appeso.
    throw new ValidationError("Esportazione non configurata: contatta chi gestisce il server.");
  }
  // Best-effort: una pulizia che fallisce non deve impedire la richiesta.
  // Solo i job dell'azienda di chi chiede: le altre le pulisce l'avvio (e, con B3, il cron).
  const organizationId = await currentOrganizationId();
  await cleanupExports({ organizationId }).catch((error) => console.error("[export] pulizia fallita:", error));

  const active = await repo.findActive();
  if (active) return toView(active);
  const created = await repo.createQueued(actor.id);
  if (!created) {
    // Un'altra richiesta e' passata nel frattempo (indice unico): vale quella.
    const raced = await repo.findActive();
    if (raced) return toView(raced);
    throw new ValidationError("Non è stato possibile avviare l'esportazione: riprova.");
  }
  // Il cancello della Partenza si ricontrolla a job creato: se e' passata nel frattempo il job si chiude e non parte.
  try {
    await assertDeletionNotStarted(created.organizationId);
  } catch (error) {
    try {
      await repo.update(created.id, { status: "failed", error: DELETION_STARTED_MESSAGE, finishedAt: new Date() });
    } catch (updateError) {
      console.error(`[export] job ${created.id} non chiuso dopo la Partenza:`, updateError);
    }
    throw error;
  }
  // Senza payload: chi, quale esportazione, mai il contenuto.
  await writeAuditLog({
    ...auditActor(actor),
    action: "organization.export.requested",
    entityType: "ExportJob",
    entityId: created.id,
  });
  void runExportJob(created.id, { organizationId: created.organizationId }).catch((error) =>
    console.error(`[export] job ${created.id} non partito:`, error),
  );
  return toView(created);
}

export { assertDeletionNotStarted } from "./export.gate";

/** L'ultima esportazione dell'azienda dell'utente (la riga e' dell'azienda del contesto). */
export async function getLatestExport(actor: AuthUser): Promise<ExportJobView | null> {
  requireSessionActor(actor);
  requirePermission(canExportOrganization(actor), "Solo l'owner può vedere le esportazioni dell'azienda");
  const job = await repo.findLatest();
  return job ? toView(job) : null;
}

/** Vita del link di download: breve, ogni gesto ne chiede uno nuovo. */
export const EXPORT_DOWNLOAD_LINK_SECONDS = 300;

export type ExportDownload =
  | { kind: "redirect"; url: string }
  | { kind: "stream"; stream: ReadableStream<Uint8Array>; fileName: string };

/**
 * Come scaricare l'archivio pronto: link firmato (S3) o flusso dei byte (disco). Il job si cerca nel contesto
 * dell'azienda: quello di un'altra azienda non si vede (RLS), quindi e' 404.
 * Scaduto 410, non ancora pronto 409. Ogni download scrive l'audit, senza payload.
 */
export async function getExportDownload(actor: AuthUser, jobId: string): Promise<ExportDownload> {
  requireSessionActor(actor);
  requirePermission(canExportOrganization(actor), "Solo l'owner può scaricare l'archivio dell'azienda");
  // Il cancello della Partenza vale anche per lo scaricamento: dopo, niente link firmati.
  await assertDeletionNotStarted(await currentOrganizationId());
  const job = await repo.findById(jobId);
  if (!job) throw new NotFoundError("Esportazione non trovata");
  const expired = job.status === "expired" || (job.status === "ready" && job.expiresAt !== null && job.expiresAt.getTime() < Date.now());
  if (expired) throw new GoneError("L'archivio è scaduto: preparane uno nuovo.");
  if (job.status !== "ready" || !job.archiveKey) throw new ConflictError("L'archivio non è ancora pronto.");
  const day = (job.finishedAt ?? new Date()).toISOString().slice(0, 10);
  const fileName = `Organizzaty-dati-${day}.zip`;
  const storage = createStorageProvider();
  // Su disco i byte passano dall'app: si apre il flusso prima dell'audit, cosi' un archivio mancante e' 404 senza riga.
  const download: ExportDownload =
    storage.backend === "local"
      ? { kind: "stream", stream: Readable.toWeb(await storage.getStream(job.archiveKey)) as ReadableStream<Uint8Array>, fileName }
      : { kind: "redirect", url: await storage.presignGet(job.archiveKey, EXPORT_DOWNLOAD_LINK_SECONDS, fileName) };
  try {
    await writeAuditLog({
      ...auditActor(actor),
      action: "organization.export.downloaded",
      entityType: "ExportJob",
      entityId: job.id,
    });
  } catch (error) {
    // Se l'audit fallisce il flusso aperto non verra' mai letto: si chiude prima di rilanciare.
    if (download.kind === "stream") await download.stream.cancel().catch(() => undefined);
    throw error;
  }
  return download;
}
