import { Prisma } from "@/generated/prisma/client";
import type { ImportJob, ImportJobStatus } from "@/generated/prisma/client";
import { platformDb, prisma } from "@/lib/db";

/**
 * Importazione (C3): la guardia delle scritture chiede se l'azienda ha un'importazione `queued` o `running`.
 * Letto con `platformDb` (come `getDeletion`), con una cache di 5 secondi per azienda: la lettura
 * al database avviene al piu' una volta ogni 5 s, e chi avvia o chiude l'importazione invalida.
 */
const CACHE_MS = 5000;
const cache = new Map<string, { value: boolean; expiresAt: number }>();

export async function hasRunningImport(organizationId: string): Promise<boolean> {
  const now = Date.now();
  const hit = cache.get(organizationId);
  if (hit && hit.expiresAt > now) return hit.value;
  const job = await platformDb.importJob.findFirst({ where: { organizationId, status: { in: ["queued", "running"] } }, select: { id: true } });
  const value = job !== null;
  cache.set(organizationId, { value, expiresAt: now + CACHE_MS });
  return value;
}

export function invalidateRunningImport(organizationId: string): void {
  cache.delete(organizationId);
}

/** Funzioni su `ImportJob` con il client `prisma` (ruolo hub_app, dentro la RLS): l'azienda viene dal contesto. */
const ACTIVE: ImportJobStatus[] = ["uploading", "queued", "running"];

/** La riga `uploading`, o `null` se ce n'e' gia' una attiva (indice unico parziale). */
export async function createUploading(requestedById: string, archiveSize: number): Promise<ImportJob | null> {
  try {
    return await prisma.importJob.create({
      data: { requestedById, status: "uploading", archiveSize: BigInt(archiveSize) },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null;
    throw error;
  }
}

export function findActive(): Promise<ImportJob | null> {
  return prisma.importJob.findFirst({ where: { status: { in: ACTIVE } }, orderBy: { createdAt: "desc" } });
}

export function findLatest(): Promise<ImportJob | null> {
  return prisma.importJob.findFirst({ orderBy: { createdAt: "desc" } });
}

/** `true` se un job dell'azienda ha ancora file da togliere. */
export async function hasCleanupPending(): Promise<boolean> {
  return (await prisma.importJob.findFirst({ where: { cleanupPending: true }, select: { id: true } })) !== null;
}

export function findById(id: string): Promise<ImportJob | null> {
  return prisma.importJob.findFirst({ where: { id } });
}

export type ImportJobPatch = Partial<
  Pick<ImportJob, "status" | "phase" | "archiveKey" | "uploadId" | "partSize" | "error" | "startedAt" | "finishedAt" | "sourceEdition" | "sourceMigration" | "fileCount" | "cleanupPending" | "queuedAt" | "heartbeatAt">
> & { uploadedKeys?: Prisma.InputJsonValue; committedAt?: Date; archiveSize?: bigint; storageBytes?: bigint; tableCounts?: Prisma.InputJsonValue; warnings?: Prisma.InputJsonValue };

export function update(id: string, data: ImportJobPatch): Promise<ImportJob> {
  return prisma.importJob.update({ where: { id }, data: { heartbeatAt: new Date(), ...data } });
}

/** Passa il job da `from` a `patch.status` solo se e' ancora in `from` (e, con `notCommitted`, senza `committedAt`): `true` se la riga e' cambiata. */
export async function transition(id: string, from: ImportJobStatus[], data: ImportJobPatch, opts: { notCommitted?: boolean } = {}): Promise<boolean> {
  const { count } = await prisma.importJob.updateMany({ where: { id, status: { in: from }, ...(opts.notCommitted ? { committedAt: null } : {}) }, data });
  return count === 1;
}

/** Job `queued` entrati in coda prima di `before` (mai presi in carico: il lancio e' fallito). Senza `queuedAt` (righe vecchie) vale `createdAt`. */
export function platformListStaleQueued(before: Date, organizationId?: string) {
  return platformDb.importJob.findMany({
    where: { ...(organizationId ? { organizationId } : {}), status: "queued", OR: [{ queuedAt: { lt: before } }, { queuedAt: null, createdAt: { lt: before } }] },
    select: { id: true, organizationId: true, uploadedKeys: true },
  });
}

/** Prende il job `queued` in modo atomico: `true` solo per chi lo porta a `running`. */
export async function claimQueued(id: string, phase: string): Promise<boolean> {
  const { count } = await prisma.importJob.updateMany({
    where: { id, status: "queued" },
    data: { status: "running", phase, startedAt: new Date(), heartbeatAt: new Date() },
  });
  return count === 1;
}

/**
 * Letture trasversali alle aziende per il job e la pulizia (come `hasRunningImport`): `platformDb`, senza RLS,
 * perche' il job parte da un id e la pulizia gira all'avvio, senza azienda nel contesto.
 */
export function platformFindJob(id: string) {
  return platformDb.importJob.findUnique({ where: { id }, select: { organizationId: true, requestedById: true, archiveKey: true, archiveSize: true, committedAt: true, uploadedKeys: true } });
}

export function platformListRunning(organizationId?: string) {
  return platformDb.importJob.findMany({ where: { ...(organizationId ? { organizationId } : {}), status: { in: ["running", "queued"] } }, select: { id: true, organizationId: true } });
}

export function platformListStaleUploads(before: Date, organizationId?: string) {
  return platformDb.importJob.findMany({
    where: { ...(organizationId ? { organizationId } : {}), status: "uploading", createdAt: { lt: before } },
    select: { id: true, organizationId: true, archiveKey: true, uploadId: true },
  });
}

/** Job `failed`/`aborted` con un archivio, chiusi (o creati, se senza fine) prima di `before`: l'archivio va tolto. */
export async function platformListExpirableArchives(before: Date): Promise<{ id: string; organizationId: string; archiveKey: string }[]> {
  const rows = await platformDb.importJob.findMany({
    where: {
      status: { in: ["failed", "aborted"] },
      archiveKey: { not: null },
      OR: [{ finishedAt: { lt: before } }, { finishedAt: null, createdAt: { lt: before } }],
    },
    select: { id: true, organizationId: true, archiveKey: true },
  });
  return rows.flatMap((r) => (r.archiveKey ? [{ id: r.id, organizationId: r.organizationId, archiveKey: r.archiveKey }] : []));
}

/** Job `done` che hanno ancora `archiveKey`: la delete dell'archivio alla chiusura e' fallita. */
export async function platformListDoneWithArchive(): Promise<{ id: string; organizationId: string; archiveKey: string }[]> {
  const rows = await platformDb.importJob.findMany({
    where: { status: "done", archiveKey: { not: null } },
    select: { id: true, organizationId: true, archiveKey: true },
  });
  return rows.flatMap((r) => (r.archiveKey ? [{ id: r.id, organizationId: r.organizationId, archiveKey: r.archiveKey }] : []));
}

/** Id dei job in coda o in corso (di qualsiasi azienda). */
export async function platformActiveIds(): Promise<string[]> {
  return (await platformDb.importJob.findMany({ where: { status: { in: ["queued", "running"] } }, select: { id: true } })).map((j) => j.id);
}

export async function platformJobIdsOf(organizationId: string): Promise<string[]> {
  return (await platformDb.importJob.findMany({ where: { organizationId }, select: { id: true } })).map((j) => j.id);
}

/** Job con file da togliere (la rimozione e' fallita): il cron riprova. */
export function platformListCleanupPending() {
  return platformDb.importJob.findMany({ where: { cleanupPending: true, committedAt: null }, select: { id: true, organizationId: true, uploadedKeys: true } });
}

/** Job `running` con `committedAt`: la chiusura `done` e' fallita. */
export function platformListCommittedRunning() {
  return platformDb.importJob.findMany({ where: { status: "running", committedAt: { not: null } }, select: { id: true, organizationId: true, requestedById: true, archiveKey: true } });
}

/** Job `running` senza segni di vita da prima di `before` e senza commit (senza `heartbeatAt`: `startedAt`). */
export function platformListStuckRunning(before: Date) {
  return platformDb.importJob.findMany({
    where: { status: "running", committedAt: null, OR: [{ heartbeatAt: { lt: before } }, { heartbeatAt: null, OR: [{ startedAt: { lt: before } }, { startedAt: null, createdAt: { lt: before } }] }] },
    select: { id: true, organizationId: true, uploadedKeys: true },
  });
}

/** Le chiavi scritte sul job, come elenco di stringhe. */
export function keysOfJob(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((k): k is string => typeof k === "string") : [];
}
