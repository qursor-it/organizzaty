import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import { UnauthorizedError } from "@/lib/errors";
import { withOrganization, withWriteExemption } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { countActiveExports, markStarted } from "@/modules/org-deletion/org-deletion.repository";
import { invalidateEntitlements, getEntitlements } from "@/modules/subscriptions/subscription.entitlements";

/**
 * Esportazione e annullo in un'azienda in cancellazione (C2, 6b): passano fino a `startedAt`, mai dopo.
 * Il cancello legge la riga `OrganizationDeletion`, non le entitlement in cache.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));
vi.mock("@/lib/storage", () => ({ createStorageProvider: () => ({ presignGet: async () => "https://storage.test/x.zip" }) }));
vi.mock("./export.job", () => ({
  cleanupExports: vi.fn(async () => ({ droppedDatabases: 0, expiredJobs: 0, failedJobs: 0 })),
  runExportJob: vi.fn(async () => undefined),
}));
vi.mock("./export.repository", async (importOriginal) => {
  const original = await importOriginal<typeof import("./export.repository")>();
  return { ...original, createQueued: vi.fn(original.createQueued) };
});

import { auth } from "@/auth";
import { requireUser } from "@/lib/auth";
import { withPublicTokenOrganization } from "@/lib/platform/public-tokens";
import { runExportJob } from "./export.job";
import * as repo from "./export.repository";
import { getExportDownload, requestOrganizationExport } from "./export.service";

const tag = `zdel${Date.now().toString(36)}`;
const O = `${tag}-o`;
const userId = `${tag}-owner`;
const memberId = `${tag}-member`;
const owner = { id: userId, role: "owner", isActive: true, via: "ui" } as AuthUser;
const member = { id: memberId, role: "member", isActive: true, via: "ui" } as AuthUser;
let originalExportUrl: string | undefined;

const attachment = () =>
  prisma.attachment.create({
    data: { fileName: "z.txt", storageBackend: "s3", storageKey: "org/z/z.txt", fileSize: 1, mimeType: "text/plain" },
  });
const exportJobs = () => platformDb.exportJob.findMany({ where: { organizationId: O }, orderBy: { createdAt: "asc" } });

/** Riporta l'azienda a `deleting` con una richiesta ancora da eseguire (startedAt nullo). */
async function resetDeleting() {
  await platformDb.exportJob.deleteMany({ where: { organizationId: O } });
  await platformDb.subscription.update({ where: { organizationId: O }, data: { status: "deleting" } });
  const data = {
    origin: "owner",
    requestedAt: new Date(Date.now() - 86_400_000),
    scheduledFor: new Date(Date.now() - 1000),
    previousStatus: "active" as const,
    state: "scheduled",
    phase: null,
    startedAt: null,
    leaseUntil: null,
  };
  await platformDb.organizationDeletion.upsert({
    where: { organizationId: O },
    create: { organizationId: O, ...data },
    update: data,
  });
  invalidateEntitlements(O);
}

beforeAll(async () => {
  await createTestOrganization({ data: { id: O, name: "ZIntegTest Deletion Export" } });
  await platformDb.user.createMany({
    data: [
      { id: userId, name: "Owner", email: `${userId}@test.local` },
      { id: memberId, name: "Member", email: `${memberId}@test.local` },
    ],
  });
  await platformDb.membership.create({ data: { organizationId: O, userId, role: Role.owner } });
  await platformDb.membership.create({ data: { organizationId: O, userId: memberId, role: Role.member } });
  originalExportUrl = process.env.DATABASE_URL_EXPORT;
  process.env.DATABASE_URL_EXPORT ||= process.env.DATABASE_URL;
}, 60_000);

beforeEach(async () => {
  vi.mocked(runExportJob).mockClear();
  await resetDeleting();
});

afterAll(async () => {
  if (originalExportUrl === undefined) delete process.env.DATABASE_URL_EXPORT;
  await platformDb.callProposal.deleteMany({ where: { organizationId: O } });
  await platformDb.fileShare.deleteMany({ where: { organizationId: O } });
  await platformDb.exportJob.deleteMany({ where: { organizationId: O } });
  await platformDb.attachment.deleteMany({ where: { organizationId: O } });
  await platformDb.notification.deleteMany({ where: { organizationId: O } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: O } });
  await platformDb.organizationSettings.deleteMany({ where: { organizationId: O } });
  await platformDb.organizationDeletion.deleteMany({ where: { organizationId: O } });
  await platformDb.membership.deleteMany({ where: { userId: { in: [userId, memberId] } } });
  await deleteTestOrganizations({ where: { id: { in: [O] } } });
  await platformDb.user.deleteMany({ where: { id: { in: [userId, memberId] } } });
  await disconnectDb();
}, 60_000);

describe("withWriteExemption(exports) in deleting", () => {
  it("passa prima di startedAt e non dopo, anche con le entitlement in cache", async () => {
    await withOrganization(O, () => withWriteExemption("exports", attachment));
    // La cache dice ancora `deleting`: la Partenza scrive startedAt senza invalidarla, e il cancello lo vede lo stesso.
    expect((await getEntitlements(O)).state).toBe("deleting");
    expect(await markStarted(O, new Date())).toBe(true);
    await expect(withOrganization(O, () => withWriteExemption("exports", attachment))).rejects.toMatchObject({
      code: "ORGANIZATION_DELETING",
    });
    // Senza l'eccezione, deleting rifiuta sempre.
    await resetDeleting();
    await expect(withOrganization(O, attachment)).rejects.toMatchObject({ code: "ORGANIZATION_DELETING" });
  });
});

describe("requireUser", () => {
  const session = () => vi.mocked(auth).mockResolvedValue({ user: { id: userId, organizationId: O } } as never);

  it("deleting passa solo con allowDeleting", async () => {
    session();
    await expect(requireUser()).rejects.toMatchObject({ code: "ORGANIZATION_DELETING" });
    await expect(requireUser({ allowLocked: true })).rejects.toMatchObject({ code: "ORGANIZATION_DELETING" });
    await expect(requireUser({ allowDeleting: true })).resolves.toMatchObject({ id: userId, organizationId: O });
  });

  it("un'azienda sparita a meta' di una sessione: Unauthorized (login), non un 500", async () => {
    const gone = `${tag}-sparita`;
    // getEntitlements su un'azienda sparita lancia (fallisce chiuso), ma requireUser non ci arriva: prima la membership manca.
    vi.mocked(auth).mockResolvedValue({ user: { id: userId, organizationId: gone } } as never);
    await expect(requireUser({ allowLocked: true, allowDeleting: true })).rejects.toBeInstanceOf(UnauthorizedError);
  });
});

describe("avvio dell'esportazione in deleting", () => {
  it("l'owner avvia prima di startedAt; dopo no e non resta un job vivo", async () => {
    const view = await withOrganization(O, () => requestOrganizationExport(owner));
    expect(view.status).toBe("queued");
    expect(runExportJob).toHaveBeenCalledTimes(1);
    await platformDb.exportJob.deleteMany({ where: { organizationId: O } });

    expect(await markStarted(O, new Date())).toBe(true);
    await expect(withOrganization(O, () => requestOrganizationExport(owner))).rejects.toMatchObject({ code: "ORGANIZATION_DELETING" });
    expect(runExportJob).toHaveBeenCalledTimes(1);
    const jobs = await exportJobs();
    expect(jobs.every((j) => j.status === "failed")).toBe(true);
  });

  it("un membro e i canali MCP e API non scrivono niente", async () => {
    await expect(withOrganization(O, () => requestOrganizationExport(member))).rejects.toMatchObject({ code: "FORBIDDEN" });
    for (const via of ["mcp", "api"] as const) {
      await expect(withOrganization(O, () => requestOrganizationExport({ ...owner, via }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(await exportJobs()).toHaveLength(0);
    expect(runExportJob).not.toHaveBeenCalled();
  });

  it("la gara: un job creato tra la lettura e la Partenza viene fermato (due promesse sincronizzate)", async () => {
    let created!: () => void;
    const reached = new Promise<void>((r) => (created = r));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const original = (await vi.importActual<typeof import("./export.repository")>("./export.repository")).createQueued;
    vi.mocked(repo.createQueued).mockImplementationOnce(async (id: string) => {
      const job = await original(id);
      created();
      await gate;
      return job;
    });

    const request = withOrganization(O, () => requestOrganizationExport(owner)).then(
      () => "ok",
      (error: { code?: string }) => error.code,
    );
    await reached;
    // La Partenza passa mentre il job e' appena nato: scrive startedAt e poi cerca i job vivi.
    expect(await markStarted(O, new Date())).toBe(true);
    release();
    expect(await request).toBe("ORGANIZATION_DELETING");
    expect(runExportJob).not.toHaveBeenCalled();
    expect(await platformDb.exportJob.count({ where: { organizationId: O, status: { in: ["queued", "running"] } } })).toBe(0);
  });

  it("il lato opposto: un job nato prima della Partenza e' visto dalla Partenza", async () => {
    await withOrganization(O, () => requestOrganizationExport(owner));
    expect(await markStarted(O, new Date())).toBe(true);
    expect(await countActiveExports(O)).toBe(1);
  });
});

describe("scaricamento in deleting", () => {
  it("prima di startedAt l'owner ottiene il link, dopo ORGANIZATION_DELETING", async () => {
    const job = await platformDb.exportJob.create({
      data: { organizationId: O, requestedById: userId, status: "ready", archiveKey: `org/${O}/exports/x.zip`, expiresAt: new Date(Date.now() + 3_600_000) },
    });
    const download = () => withOrganization(O, () => getExportDownload(owner, job.id));
    await expect(download()).resolves.toMatchObject({ kind: "redirect", url: expect.any(String) });
    expect(await markStarted(O, new Date())).toBe(true);
    await expect(download()).rejects.toMatchObject({ code: "ORGANIZATION_DELETING" });
  });
});

describe("cancello senza riga OrganizationDeletion", () => {
  it("azienda in deleting senza la riga: l'esportazione e' rifiutata (fallisce chiuso)", async () => {
    await platformDb.organizationDeletion.deleteMany({ where: { organizationId: O } });
    await expect(withOrganization(O, () => requestOrganizationExport(owner))).rejects.toMatchObject({ code: "ORGANIZATION_DELETING" });
    expect(runExportJob).not.toHaveBeenCalled();
    // locked senza riga: il cancello non rifiuta.
    await platformDb.subscription.update({ where: { organizationId: O }, data: { status: "suspended" } });
    invalidateEntitlements(O);
    await expect(withOrganization(O, () => requestOrganizationExport(owner))).resolves.toMatchObject({ status: "queued" });
  });
});

describe("runExportJob in deleting", () => {
  it("dopo startedAt un job queued si segna failed e non parte", async () => {
    const { runExportJob: real } = await vi.importActual<typeof import("./export.job")>("./export.job");
    const job = await platformDb.exportJob.create({ data: { organizationId: O, requestedById: userId, status: "queued" } });
    expect(await markStarted(O, new Date())).toBe(true);
    await real(job.id, { organizationId: O });
    const after = await platformDb.exportJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(after.status).toBe("failed");
    expect(after.startedAt).toBeNull();
    expect(after.error).toMatch(/cancellazione/);
  });
});

describe("link pubblici", () => {
  it("/s e /call: in deleting rispondono non trovato", async () => {
    await platformDb.fileShare.create({ data: { organizationId: O, type: "download", title: "z", publicToken: `${tag}-s`, passwordHash: "x" } });
    await platformDb.callProposal.create({ data: { organizationId: O, title: "z", publicToken: `${tag}-c` } });
    for (const [kind, token] of [["fileShare", `${tag}-s`], ["callProposal", `${tag}-c`]] as const) {
      await expect(withPublicTokenOrganization(kind, token, async () => "dentro", () => "non trovato")).resolves.toBe("non trovato");
    }
  });
});
