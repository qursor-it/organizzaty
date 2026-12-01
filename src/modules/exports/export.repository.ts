import { Prisma } from "@/generated/prisma/client";
import type { ExportJob, ExportJobStatus } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";

/**
 * Accesso a `ExportJob` con il client `prisma` (ruolo `hub_app`, dentro la
 * RLS): l'azienda viene dal contesto (richiesta o `withOrganization`). Un
 * solo job attivo per azienda lo garantisce l'indice unico parziale
 * `ExportJob_active_per_organization`.
 */

const ACTIVE: ExportJobStatus[] = ["queued", "running"];

/** La riga `queued`, o `null` se ce n'e' gia' una attiva (indice unico). */
export async function createQueued(requestedById: string): Promise<ExportJob | null> {
  try {
    return await prisma.exportJob.create({ data: { requestedById, status: "queued" } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null;
    throw error;
  }
}

export function findActive(): Promise<ExportJob | null> {
  return prisma.exportJob.findFirst({ where: { status: { in: ACTIVE } }, orderBy: { createdAt: "desc" } });
}

export function findLatest(): Promise<ExportJob | null> {
  return prisma.exportJob.findFirst({ orderBy: { createdAt: "desc" } });
}

export function findById(id: string): Promise<ExportJob | null> {
  return prisma.exportJob.findFirst({ where: { id } });
}

export type ExportJobPatch = Partial<
  Pick<
    ExportJob,
    "status" | "phase" | "archiveKey" | "archiveSize" | "fileCount" | "error" | "expiresAt" | "startedAt" | "finishedAt"
  >
> & {
  tableCounts?: Prisma.InputJsonValue;
  warnings?: Prisma.InputJsonValue;
  exclusions?: Prisma.InputJsonValue;
};

export function update(id: string, data: ExportJobPatch): Promise<ExportJob> {
  return prisma.exportJob.update({ where: { id }, data });
}

/**
 * Attivi da chiudere: `running` fermi dal `runningCutoff`, `queued` creati prima
 * di `queuedCutoff`; con `all` tutti gli attivi.
 */
export function listStale(runningCutoff: Date, queuedCutoff: Date, all = false): Promise<ExportJob[]> {
  return prisma.exportJob.findMany({
    where: {
      status: { in: ACTIVE },
      ...(all
        ? {}
        : {
            OR: [
              { status: "queued", createdAt: { lt: queuedCutoff } },
              { status: "running", startedAt: { lt: runningCutoff } },
              { status: "running", startedAt: null, createdAt: { lt: runningCutoff } },
            ],
          }),
    },
  });
}

/** Gli id di tutti i job dell'azienda del contesto (per riconoscere i suoi database temporanei). */
export async function listIds(): Promise<string[]> {
  return (await prisma.exportJob.findMany({ select: { id: true } })).map((j) => j.id);
}

export function listActive(): Promise<ExportJob[]> {
  return prisma.exportJob.findMany({ where: { status: { in: ACTIVE } } });
}

export function listExpired(now: Date): Promise<ExportJob[]> {
  return prisma.exportJob.findMany({ where: { status: "ready", expiresAt: { lt: now } } });
}

/** Le aziende, per la pulizia (il modello `Organization` non ha policy). */
export async function listOrganizationIds(): Promise<string[]> {
  const rows = await prisma.organization.findMany({ select: { id: true } });
  return rows.map((r) => r.id);
}
