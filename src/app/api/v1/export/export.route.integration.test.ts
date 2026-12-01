import { vi } from "vitest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import type { StorageProvider } from "@/lib/storage/types";
import { S3StorageProvider } from "@/lib/storage/s3";

/**
 * Le rotte dell'esportazione dell'azienda: sessione e solo sessione, solo owner,
 * il job di un'altra azienda non esiste (404), il link firmato dura 300 secondi.
 * Il repository e il service sono quelli veri; si fingono `requireUser`, lo
 * storage (un S3Provider senza rete: la firma e' un calcolo locale) e il job
 * (che non deve partire davvero).
 */
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/exports/export.job", () => ({
  runExportJob: vi.fn(async () => {}),
  cleanupExports: vi.fn(async () => ({ droppedDatabases: 0, expiredJobs: 0, failedJobs: 0 })),
}));
const storageState = vi.hoisted(() => ({ override: null as unknown }));
vi.mock("@/lib/storage", async () => {
  const { S3StorageProvider: Provider } = await import("@/lib/storage/s3");
  return {
    createStorageProvider: () =>
      (storageState.override as StorageProvider | null) ??
      new Provider({
        endpoint: "http://127.0.0.1:9",
        region: "fsn1",
        bucket: "bucket-prova",
        accessKeyId: "AKIAPROVA",
        secretAccessKey: "segreto-di-prova",
        forcePathStyle: true,
      }),
  };
});

import { requireUser } from "@/lib/auth";
import { UnauthorizedError } from "@/lib/errors";
import { runExportJob } from "@/modules/exports/export.job";
import { GET as getStatus, POST as startExport } from "./route";
import { GET as download } from "./[id]/download/route";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

const orgIds: string[] = [];
let A = "";
let B = "";
const savedExportUrl = process.env.DATABASE_URL_EXPORT;

type Via = "ui" | "api" | "mcp";
const utente = (organizationId: string, opts: { role?: Role; via?: Via } = {}) => ({
  id: "u-zinteg-export",
  name: "Utente",
  email: "u@test.local",
  role: opts.role ?? Role.owner,
  isActive: true,
  isServiceAccount: false,
  organizationId,
  moduleAccess: {},
  via: opts.via ?? "ui",
});

/** Esegue la rotta come la richiesta di quell'utente: la sua azienda e' il contesto. */
async function come<T>(user: ReturnType<typeof utente>, fn: () => Promise<T>): Promise<T> {
  vi.mocked(requireUser).mockResolvedValue(user);
  return withOrganization(user.organizationId, fn);
}

async function creaJob(organizationId: string, data: Record<string, unknown> = {}) {
  return platformDb.exportJob.create({
    data: { organizationId, requestedById: "u-zinteg-export", status: "ready", ...data },
  });
}

const callDownload = (id: string) =>
  download(new Request(`http://test/api/v1/export/${id}/download`), { params: Promise.resolve({ id }) });

const domani = () => new Date(Date.now() + 86_400_000);

beforeAll(async () => {
  process.env.DATABASE_URL_EXPORT ||= "postgresql://non-usata@127.0.0.1:1/x";
  const a = await createTestOrganization({ data: { name: "ZIntegTest Export A" } });
  const b = await createTestOrganization({ data: { name: "ZIntegTest Export B" } });
  A = a.id;
  B = b.id;
  orgIds.push(A, B);
  // L'audit nomina chi ha scaricato: l'utente deve esistere.
  await platformDb.user.upsert({
    where: { id: "u-zinteg-export" },
    create: { id: "u-zinteg-export", name: "Utente", email: "u-zinteg-export@test.local" },
    update: {},
  });
});

afterEach(async () => {
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.exportJob.deleteMany({ where: { organizationId: { in: orgIds } } });
  vi.mocked(requireUser).mockReset();
  vi.mocked(runExportJob).mockClear();
});

afterAll(async () => {
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  await platformDb.user.deleteMany({ where: { id: "u-zinteg-export" } });
  if (savedExportUrl === undefined) delete process.env.DATABASE_URL_EXPORT;
  else process.env.DATABASE_URL_EXPORT = savedExportUrl;
});

describe("POST/GET /api/v1/export", () => {
  it("senza sessione: 401", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    expect((await withOrganization(A, () => startExport())).status).toBe(401);
    expect((await withOrganization(A, () => getStatus())).status).toBe(401);
    expect((await withOrganization(A, () => callDownload("x"))).status).toBe(401);
  });

  it("un member: 403 su avvio, stato e download", async () => {
    const member = utente(A, { role: Role.member });
    expect((await come(member, () => startExport())).status).toBe(403);
    expect((await come(member, () => getStatus())).status).toBe(403);
    const job = await creaJob(A, { archiveKey: `org/${A}/exports/x.zip`, expiresAt: domani() });
    expect((await come(member, () => callDownload(job.id))).status).toBe(403);
    expect(await platformDb.exportJob.count({ where: { organizationId: A } })).toBe(1);
  });

  it.each<Via>(["api", "mcp"])("un token (%s) non avvia, non legge lo stato e non scarica, nemmeno da owner", async (via) => {
    const token = utente(A, { via });
    const job = await creaJob(A, { archiveKey: `org/${A}/exports/x.zip`, expiresAt: domani() });

    expect((await come(token, () => startExport())).status).toBe(403);
    expect((await come(token, () => getStatus())).status).toBe(403);
    expect((await come(token, () => callDownload(job.id))).status).toBe(403);

    expect(runExportJob).not.toHaveBeenCalled();
    expect(await platformDb.exportJob.count({ where: { organizationId: A } })).toBe(1);
    expect(await platformDb.auditLog.count({ where: { organizationId: A } })).toBe(0);
  });

  it("l'owner dalla sessione avvia (202), il job parte e lo stato lo mostra", async () => {
    const owner = utente(A);
    const res = await come(owner, () => startExport());
    expect(res.status).toBe(202);
    const { data } = await res.json();
    expect(data.status).toBe("queued");
    expect(runExportJob).toHaveBeenCalledOnce();

    const status = await (await come(owner, () => getStatus())).json();
    expect(status.data.job).toMatchObject({ id: data.id, status: "queued" });
    // Una seconda richiesta ritorna il job attivo, non ne crea un altro.
    const again = await (await come(owner, () => startExport())).json();
    expect(again.data.id).toBe(data.id);
  });

  it("lo stato e' dell'azienda: B non vede l'esportazione di A, e senza job e' { job: null }", async () => {
    await creaJob(A);
    const mine = await (await come(utente(A), () => getStatus())).json();
    expect(mine.data.job).not.toBeNull();
    const theirs = await (await come(utente(B), () => getStatus())).json();
    expect(theirs.data.job).toBeNull();
  });
});

describe("GET /api/v1/export/[id]/download", () => {
  it("ready: 302 verso un link firmato di 300 secondi, con il nome del file, e scrive l'audit", async () => {
    const key = `org/${A}/exports/pronto.zip`;
    const job = await creaJob(A, {
      archiveKey: key,
      expiresAt: domani(),
      finishedAt: new Date("2026-10-05T10:00:00Z"),
    });
    const res = await come(utente(A), () => callDownload(job.id));

    expect(res.status).toBe(302);
    const location = res.headers.get("location") ?? "";
    expect(location).toContain("X-Amz-Expires=300");
    expect(location).toContain(key);
    expect(decodeURIComponent(location)).toContain('filename="Organizzaty-dati-2026-10-05.zip"');
    expect(location).not.toContain(B);

    const audit = await platformDb.auditLog.findMany({ where: { entityId: job.id } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "organization.export.downloaded",
      organizationId: A,
      userId: "u-zinteg-export",
      channel: "ui",
    });
    expect(audit[0].before).toBeNull();
    expect(audit[0].after).toBeNull();

    // Un secondo download scrive un'altra riga.
    await come(utente(A), () => callDownload(job.id));
    expect(await platformDb.auditLog.count({ where: { entityId: job.id } })).toBe(2);
  });

  it("provider su disco: 200 con i byte dell'archivio, intestazioni di download e una sola riga di audit", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-local-"));
    const local = new LocalFileStorageProvider(dir);
    const key = `org/${A}/exports/locale.zip`;
    const bytes = Buffer.from("PK-finto-archivio");
    await local.put(key, bytes);
    storageState.override = local;
    try {
      const job = await creaJob(A, { archiveKey: key, expiresAt: domani(), finishedAt: new Date("2026-10-05T10:00:00Z") });
      const res = await come(utente(A), () => callDownload(job.id));
      expect(res.status).toBe(200);
      expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);
      expect(res.headers.get("content-type")).toBe("application/zip");
      expect(res.headers.get("content-disposition")).toBe('attachment; filename="Organizzaty-dati-2026-10-05.zip"');
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await platformDb.auditLog.count({ where: { entityId: job.id, action: "organization.export.downloaded" } })).toBe(1);

      // Il job di un'altra azienda resta 404 anche col provider su disco.
      const jobB = await creaJob(B, { archiveKey: key, expiresAt: domani() });
      expect((await come(utente(A), () => callDownload(jobB.id))).status).toBe(404);
      // Un member: 403, senza audit.
      const denied = await come(utente(A, { role: Role.member }), () => callDownload(job.id));
      expect(denied.status).toBe(403);
      expect(await platformDb.auditLog.count({ where: { entityId: job.id } })).toBe(1);
    } finally {
      storageState.override = null;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("il job di un'altra azienda: 404, e niente audit ne' link", async () => {
    const jobB = await creaJob(B, { archiveKey: `org/${B}/exports/di-b.zip`, expiresAt: domani() });
    const res = await come(utente(A), () => callDownload(jobB.id));

    expect(res.status).toBe(404);
    expect(res.headers.get("location")).toBeNull();
    expect(JSON.stringify(await res.json())).not.toContain(B);
    expect(await platformDb.auditLog.count({ where: { entityId: jobB.id } })).toBe(0);
  });

  it("un id che non esiste: 404", async () => {
    expect((await come(utente(A), () => callDownload("non-esiste"))).status).toBe(404);
  });

  it("scaduto (stato expired o data passata): 410, senza audit", async () => {
    const expired = await creaJob(A, { status: "expired" });
    expect((await come(utente(A), () => callDownload(expired.id))).status).toBe(410);
    await platformDb.exportJob.deleteMany({ where: { organizationId: A } });
    const late = await creaJob(A, { archiveKey: `org/${A}/exports/vecchio.zip`, expiresAt: new Date(Date.now() - 1000) });
    expect((await come(utente(A), () => callDownload(late.id))).status).toBe(410);
    expect(await platformDb.auditLog.count({ where: { organizationId: A } })).toBe(0);
  });

  it.each(["queued", "running", "failed"] as const)("non pronto (%s): 409", async (status) => {
    const job = await creaJob(A, { status });
    expect((await come(utente(A), () => callDownload(job.id))).status).toBe(409);
    expect(await platformDb.auditLog.count({ where: { organizationId: A } })).toBe(0);
  });
});

describe("S3StorageProvider.presignGet", () => {
  it("firma per il tempo chiesto e porta il nome nel Content-Disposition", async () => {
    const p = new S3StorageProvider({
      endpoint: "http://127.0.0.1:9",
      region: "fsn1",
      bucket: "b",
      accessKeyId: "k",
      secretAccessKey: "s",
      forcePathStyle: true,
    });
    const url = await p.presignGet("org/x/exports/1.zip", 120, 'a"b.zip');
    expect(url).toContain("X-Amz-Expires=120");
    expect(decodeURIComponent(url)).toContain('filename="a_b.zip"');
  });
});
