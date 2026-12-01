import type { Readable } from "node:stream";
import type { ImportJob } from "@/generated/prisma/client";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { prisma } from "@/lib/db";
import { currentOrganizationId } from "@/lib/organization-context";
import { type AuthUser, requirePermission } from "@/lib/permissions";
import { createStorageProvider, organizationKeyPrefix } from "@/lib/storage";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import {
  MAX_PART_BYTES,
  MAX_PARTS,
  MIN_PART_BYTES,
  sortAndValidateParts,
  type MultipartPart,
  type PresignedPart,
} from "@/lib/storage/multipart";
import { auditActor, writeAuditLog } from "@/modules/audit/audit.service";
import { findPlatformSettings } from "@/modules/subscriptions/subscription.repository";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { getStorageUsedBytes } from "@/modules/subscriptions/subscription.storage";
import { assertOrganizationEmpty } from "./import.empty";
import { canImportOrganization, requireImportSessionActor } from "./import.permissions";
import * as repo from "./import.repository";
import { completeImportSchema, IMPORT_ERROR_MESSAGES, startImportSchema } from "./import.schema";
import { importMaxBytes } from "./import.limits";
import { runImportJob } from "./import.job";
import { ImportError } from "./import.types";

const CLOSED_MESSAGE = "Il caricamento e' gia' stato chiuso o annullato";

/** Vita del link firmato di una parte. */
export const IMPORT_PART_URL_SECONDS = 15 * 60;

export interface ImportJobView {
  id: string;
  status: ImportJob["status"];
  phase: string | null;
  archiveSize: number | null;
  error: string | null;
}


function toView(job: ImportJob): ImportJobView {
  return {
    id: job.id,
    status: job.status,
    phase: job.phase,
    archiveSize: job.archiveSize === null ? null : Number(job.archiveSize),
    error: job.error,
  };
}

/** Dimensione di una parte: 16 MB, o la piu' piccola che tiene l'archivio in MAX_PARTS parti (al piu' 128 MB). */
export function planParts(size: number): { partSize: number; parts: number } {
  let partSize = MIN_PART_BYTES;
  if (Math.ceil(size / partSize) > MAX_PARTS) partSize = Math.min(MAX_PART_BYTES, Math.ceil(size / MAX_PARTS));
  return { partSize, parts: Math.ceil(size / partSize) };
}

function requireOwner(actor: AuthUser): void {
  requireImportSessionActor(actor);
  requirePermission(canImportOrganization(actor), "Solo l'owner può importare un archivio nell'azienda");
}

async function requireEnabled(): Promise<void> {
  const settings = await findPlatformSettings();
  if (!settings?.importEnabled) throw new NotFoundError("Importazione non disponibile");
}

/** Il job dell'azienda del contesto (RLS): quello di un'altra azienda e' 404. */
async function requireJob(jobId: string): Promise<ImportJob> {
  const job = await repo.findById(jobId);
  if (!job) throw new NotFoundError("Importazione non trovata");
  return job;
}

type UploadingJob = ImportJob & { archiveKey: string; uploadId: string; partSize: number };

function requireUploading(job: ImportJob): asserts job is UploadingJob {
  if (job.status !== "uploading" || !job.archiveKey || !job.uploadId || !job.partSize || job.archiveSize === null) {
    throw new ImportError("import-active", "Il caricamento non è più in corso");
  }
}

const expectedParts = (job: UploadingJob): number => Math.ceil(Number(job.archiveSize) / job.partSize);

/**
 * Apre il caricamento: controlla permessi, interruttore, edizione, tetti (assoluto e di fascia: al piu' il
 * doppio dello spazio libero) e azienda vuota, poi crea il job `uploading` e il multiparte.
 * Il nome del file serve solo alla validazione: non si salva e non va nell'audit.
 */
export async function startImportUpload(
  actor: AuthUser,
  input: { size: number; fileName: string },
): Promise<{ jobId: string; partSize: number; parts: number }> {
  requireOwner(actor);
  await requireEnabled();
  const { size } = startImportSchema.parse(input);
  const organizationId = await currentOrganizationId();
  if (await repo.hasCleanupPending()) throw new ImportError("cleanup-pending", IMPORT_ERROR_MESSAGES["cleanup-pending"]);
  if (size > importMaxBytes()) throw new ImportError("archive-too-large", "L'archivio supera la dimensione massima ammessa");
  const { limits, writable } = await getEntitlements(organizationId);
  if (!writable) throw new ImportError("organization-locked", "L'azienda è bloccata: non si può importare finché non torna attiva");
  if (limits.storageBytes !== null) {
    const free = Math.max(0, limits.storageBytes - (await getStorageUsedBytes(organizationId)));
    if (size > 2 * free) {
      throw new ImportError("archive-too-large", "L'archivio è troppo grande rispetto allo spazio della tua fascia");
    }
  }
  const storage = createStorageProvider();
  await assertOrganizationEmpty(prisma, organizationId, storage);

  const job = await repo.createUploading(actor.id, size);
  if (!job) throw new ImportError("import-active", "C'è già un'importazione in corso per questa azienda");
  const { partSize, parts } = planParts(size);
  const archiveKey = `${organizationKeyPrefix(organizationId)}imports/${job.id}.zip`;
  try {
    const { uploadId } = await storage.createMultipart(archiveKey, "application/zip");
    await repo.update(job.id, { archiveKey, uploadId, partSize });
  } catch (error) {
    await repo
      .update(job.id, { status: "failed", error: "import-unavailable", finishedAt: new Date() })
      .catch(() => undefined);
    throw error;
  }
  await writeAuditLog({
    ...auditActor(actor),
    action: "organization.import.started",
    entityType: "ImportJob",
    entityId: job.id,
    after: { size, parts },
  });
  return { jobId: job.id, partSize, parts };
}

/** Il link per caricare una parte (15 minuti); `null` sul disco, dove le parti passano dal server. */
export async function presignImportPart(
  actor: AuthUser,
  jobId: string,
  partNumber: number,
): Promise<PresignedPart | null> {
  requireOwner(actor);
  await requireEnabled();
  const job = await requireJob(jobId);
  requireUploading(job);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > expectedParts(job)) {
    throw new ValidationError("Numero di parte non valido");
  }
  // Dimensione esatta della parte, firmata nel link: tutte uguali a partSize tranne l'ultima (il resto).
  const total = Number(job.archiveSize);
  const length = Math.min(job.partSize, total - (partNumber - 1) * job.partSize);
  return createStorageProvider().presignPart(job.archiveKey, job.uploadId, partNumber, IMPORT_PART_URL_SECONDS, length);
}

/**
 * Riceve una parte sul disco (dove non ci sono link firmati). Con S3 la rotta non esiste: 404.
 * Il tetto dei byte e' controllato dalla rotta (Content-Length) e dal provider (conteggio reale).
 */
export async function uploadImportPart(
  actor: AuthUser,
  jobId: string,
  partNumber: number,
  body: Readable,
): Promise<{ etag: string }> {
  requireOwner(actor);
  await requireEnabled();
  const job = await requireJob(jobId);
  requireUploading(job);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > expectedParts(job)) {
    throw new ValidationError("Numero di parte non valido");
  }
  const storage = createStorageProvider();
  if (!(storage instanceof LocalFileStorageProvider)) throw new NotFoundError("Rotta non disponibile");
  return storage.uploadPart(job.archiveKey, job.uploadId, partNumber, body);
}

/**
 * Chiude il caricamento: completa il multiparte, confronta la dimensione reale con la dichiarata e col
 * tetto (un URL firmato non limita i byte di una parte): se non tornano cancella l'oggetto e il job passa
 * a `failed`. Altrimenti il job passa a `queued`; poi parte `runImportJob`, staccato.
 */
export async function completeImportUpload(
  actor: AuthUser,
  jobId: string,
  parts: MultipartPart[],
): Promise<ImportJobView> {
  requireOwner(actor);
  await requireEnabled();
  const parsed = completeImportSchema.parse({ parts });
  const job = await requireJob(jobId);
  requireUploading(job);
  const sorted = sortAndValidateParts(parsed.parts);
  if (sorted.length !== expectedParts(job)) throw new ValidationError("Il numero di parti non corrisponde");

  const storage = createStorageProvider();
  const declared = Number(job.archiveSize);
  const { size } = await storage.completeMultipart(job.archiveKey, job.uploadId, sorted);
  if (size !== declared || size > importMaxBytes()) {
    await storage.delete(job.archiveKey).catch((error) => console.error("[import] oggetto non cancellato:", error));
    await repo.transition(job.id, ["uploading"], {
      status: "failed",
      error: "size-mismatch",
      finishedAt: new Date(),
    });
    throw new ImportError("size-mismatch", "La dimensione del file caricato non corrisponde a quella dichiarata");
  }
  // Passaggio atomico: se nel frattempo il caricamento e' stato annullato, l'archivio completato va tolto.
  const moved = await repo.transition(job.id, ["uploading"], { status: "queued", archiveSize: BigInt(size), queuedAt: new Date() });
  repo.invalidateRunningImport(job.organizationId);
  if (!moved) {
    await storage.delete(job.archiveKey).catch((error) => console.error("[import] oggetto non cancellato:", error));
    throw new ImportError("import-active", CLOSED_MESSAGE);
  }
  const queued = (await repo.findById(job.id)) ?? job;
  // Senza await, come requestOrganizationExport: il job gira staccato dalla richiesta.
  void runImportJob(job.id).catch((error) => console.error("[import] avvio del job fallito:", error));
  await writeAuditLog({
    ...auditActor(actor),
    action: "organization.import.uploaded",
    entityType: "ImportJob",
    entityId: job.id,
    after: { size, parts: sorted.length },
  });
  return toView(queued);
}

/** Annulla un caricamento in corso: abortisce il multiparte e lascia il job `aborted`. */
export async function abortImport(actor: AuthUser, jobId: string): Promise<ImportJobView> {
  // Niente interruttore: spegnerlo non deve impedire di ripulire un caricamento aperto.
  requireOwner(actor);
  const job = await requireJob(jobId);
  requireUploading(job);
  // Prima il passaggio di stato (atomico), poi il multiparte: un completamento concorrente vince o perde per intero.
  if (!(await repo.transition(job.id, ["uploading"], { status: "aborted", finishedAt: new Date() }))) {
    throw new ImportError("import-active", CLOSED_MESSAGE);
  }
  await createStorageProvider().abortMultipart(job.archiveKey, job.uploadId);
  const aborted = (await repo.findById(job.id)) ?? job;
  await writeAuditLog({
    ...auditActor(actor),
    action: "organization.import.aborted",
    entityType: "ImportJob",
    entityId: job.id,
  });
  return toView(aborted);
}

/** L'ultima importazione dell'azienda dell'utente. */
export async function getLatestImport(actor: AuthUser): Promise<ImportJobView | null> {
  requireOwner(actor);
  await requireEnabled();
  const job = await repo.findLatest();
  return job ? toView(job) : null;
}

/**
 * Cosa mostra la scheda «Importa un archivio»: `null` se va nascosta, altrimenti l'ultimo job e il tetto
 * dell'archivio. Visibile solo all'owner, con l'edizione e l'interruttore accesi, e se l'azienda e' vuota
 * oppure ha un job non concluso (in corso o fallito resta visibile).
 */
export async function getImportCardState(
  actor: AuthUser,
): Promise<{ latestJob: ImportJobView | null; maxBytes: number } | null> {
  if (!canImportOrganization(actor) || actor.via !== "ui") return null;
  const settings = await findPlatformSettings();
  if (!settings?.importEnabled) return null;
  const job = await repo.findLatest();
  const latestJob = job ? toView(job) : null;
  if (latestJob && ["uploading", "queued", "running", "failed"].includes(latestJob.status)) {
    return { latestJob, maxBytes: importMaxBytes() };
  }
  try {
    await assertOrganizationEmpty(prisma, await currentOrganizationId(), createStorageProvider());
  } catch (error) {
    if (!(error instanceof ImportError && error.importCode === "organization-not-empty")) {
      console.error("[import] controllo azienda vuota non riuscito, scheda nascosta", error);
    }
    return null;
  }
  return { latestJob, maxBytes: importMaxBytes() };
}
