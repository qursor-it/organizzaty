import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { NotFoundError, PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import { withOrganization } from "@/lib/organization-context";
import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";

/**
 * Servizio dell'upload dell'importazione con il database vero e lo storage su disco in una cartella
 * temporanea. Con DATABASE_URL_APP il client e' hub_app (RLS accesa); senza, il proprietario.
 */
let root = "";
let storage: LocalFileStorageProvider;
vi.mock("@/lib/storage", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/storage")>();
  return { ...original, createStorageProvider: () => storage };
});

vi.mock("./import.job", () => ({ runImportJob: async () => undefined }));

import { abortImport, completeImportUpload, getLatestImport, presignImportPart, startImportUpload } from "./import.service";

const A = "zinteg-svc-a";
const B = "zinteg-svc-b";
const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
let previousEnabled: boolean | null | undefined;

const ownerOf = (id: string): AuthUser => ({ id, role: "owner", isActive: true, via: "ui" }) as AuthUser;
const memberOf = (id: string): AuthUser => ({ id, role: "member", isActive: true, via: "ui" }) as AuthUser;
const inA = <T>(fn: () => Promise<T>) => withOrganization(A, fn);
const inB = <T>(fn: () => Promise<T>) => withOrganization(B, fn);
const SIZE = 5;

async function setEnabled(value: boolean) {
  await owner.query(`UPDATE "PlatformSettings" SET "importEnabled" = $1 WHERE id = 'platform'`, [value]);
}

async function status(jobId: string): Promise<string> {
  return (await owner.query(`SELECT status FROM "ImportJob" WHERE id = $1`, [jobId])).rows[0].status;
}

async function closeActive() {
  await owner.query(`UPDATE "ImportJob" SET status = 'aborted' WHERE "organizationId" = ANY($1) AND status IN ('uploading','queued','running')`, [[A, B]]);
}

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "import-svc-"));
  storage = new LocalFileStorageProvider(root);
  await owner.connect();
  for (const id of [A, B]) {
    await owner.query(`INSERT INTO "Organization" (id, name, "updatedAt") VALUES ($1, 'ZInteg Svc', now()) ON CONFLICT DO NOTHING`, [id]);
    await owner.query(
      `INSERT INTO "Subscription" (id, "organizationId", "planId", status, "storageLimitBytesOverride", "userLimitOverride", "updatedAt")
       SELECT $1, $2, p.id, 'active', -1, -1, now() FROM "Plan" p WHERE p.key = 'team' ON CONFLICT DO NOTHING`,
      [`sub-${id}`, id],
    );
    invalidateEntitlements(id);
  }
  for (const u of ["u-a", "u-b", "u-m"]) {
    await owner.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ($1, 'Prova', $2, now()) ON CONFLICT DO NOTHING`, [`zinteg-${u}`, `zinteg-${u}@test.local`]);
  }
  const row = await owner.query(`SELECT "importEnabled" FROM "PlatformSettings" WHERE id = 'platform'`);
  previousEnabled = row.rows[0]?.importEnabled ?? null;
  if (previousEnabled === null) await owner.query(`INSERT INTO "PlatformSettings" (id, "updatedAt") VALUES ('platform', now())`);
  await setEnabled(true);
}, 60_000);

afterAll(async () => {
  if (typeof previousEnabled === "boolean") await setEnabled(previousEnabled);
  else if (previousEnabled === null) await owner.query(`DELETE FROM "PlatformSettings" WHERE id = 'platform'`);
  await owner.query(`DELETE FROM "AuditLog" WHERE "organizationId" = ANY($1)`, [[A, B]]);
  await owner.query(`DELETE FROM "ImportJob" WHERE "organizationId" = ANY($1)`, [[A, B]]);
  await owner.query(`DELETE FROM "Subscription" WHERE "organizationId" = ANY($1)`, [[A, B]]);
  await owner.query(`DELETE FROM "Organization" WHERE id = ANY($1)`, [[A, B]]);
  await owner.query(`DELETE FROM "User" WHERE id LIKE 'zinteg-u-%'`);
  await owner.end();
  await rm(root, { recursive: true, force: true });
});

describe("servizio dell'upload dell'importazione", () => {
  it("flusso completo: start, parti su disco, complete -> queued con l'oggetto presente e audit senza il nome", async () => {
    const started = await inA(() => startImportUpload(ownerOf("zinteg-u-a"), { size: SIZE, fileName: "segreto-cliente.zip" }));
    expect(started).toMatchObject({ parts: 1 });
    const key = `org/${A}/imports/${started.jobId}.zip`;
    const job = (await owner.query(`SELECT "uploadId" FROM "ImportJob" WHERE id = $1`, [started.jobId])).rows[0];
    expect(await inA(() => presignImportPart(ownerOf("zinteg-u-a"), started.jobId, 1))).toBeNull();
    const { etag } = await storage.uploadPart(key, job.uploadId, 1, Readable.from([Buffer.from("12345")]));
    const view = await inA(() => completeImportUpload(ownerOf("zinteg-u-a"), started.jobId, [{ partNumber: 1, etag }]));
    expect(view.status).toBe("queued");
    expect((await stat(path.join(root, key))).size).toBe(SIZE);
    expect((await inA(() => getLatestImport(ownerOf("zinteg-u-a"))))?.id).toBe(started.jobId);

    const audit = await owner.query(`SELECT action, before, after FROM "AuditLog" WHERE "entityId" = $1 ORDER BY "createdAt"`, [started.jobId]);
    expect(audit.rows.map((r) => r.action)).toEqual(["organization.import.started", "organization.import.uploaded"]);
    expect(JSON.stringify(audit.rows)).not.toContain("segreto-cliente");

    // Con un job attivo (queued) un secondo start e' rifiutato dall'indice parziale.
    await expect(inA(() => startImportUpload(ownerOf("zinteg-u-a"), { size: SIZE, fileName: "b.zip" }))).rejects.toMatchObject({ importCode: "import-active" });
    await closeActive();
  });

  it("un member non puo' avviare l'importazione", async () => {
    await expect(inA(() => startImportUpload(memberOf("zinteg-u-m"), { size: SIZE, fileName: "a.zip" }))).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("l'owner di B non vede il job di A (RLS): presign, complete e abort sono 404; abort di A toglie la cartella delle parti", async () => {
    const started = await inA(() => startImportUpload(ownerOf("zinteg-u-a"), { size: SIZE, fileName: "a.zip" }));
    await expect(inB(() => presignImportPart(ownerOf("zinteg-u-b"), started.jobId, 1))).rejects.toBeInstanceOf(NotFoundError);
    await expect(inB(() => completeImportUpload(ownerOf("zinteg-u-b"), started.jobId, [{ partNumber: 1, etag: "x" }]))).rejects.toBeInstanceOf(NotFoundError);
    await expect(inB(() => abortImport(ownerOf("zinteg-u-b"), started.jobId))).rejects.toBeInstanceOf(NotFoundError);
    expect(await status(started.jobId)).toBe("uploading");

    const { uploadId } = (await owner.query(`SELECT "uploadId" FROM "ImportJob" WHERE id = $1`, [started.jobId])).rows[0];
    expect(existsSync(path.join(root, ".multipart", uploadId))).toBe(true);
    const aborted = await inA(() => abortImport(ownerOf("zinteg-u-a"), started.jobId));
    expect(aborted.status).toBe("aborted");
    expect(existsSync(path.join(root, ".multipart", uploadId))).toBe(false);
    expect(existsSync(path.join(root, "org", A, "imports", `${started.jobId}.zip`))).toBe(false);
  });

  it("abort dopo il complete: 409 e il job resta queued", async () => {
    const started = await inA(() => startImportUpload(ownerOf("zinteg-u-a"), { size: SIZE, fileName: "a.zip" }));
    const key = `org/${A}/imports/${started.jobId}.zip`;
    const { uploadId } = (await owner.query(`SELECT "uploadId" FROM "ImportJob" WHERE id = $1`, [started.jobId])).rows[0];
    const { etag } = await storage.uploadPart(key, uploadId, 1, Readable.from([Buffer.from("12345")]));
    await inA(() => completeImportUpload(ownerOf("zinteg-u-a"), started.jobId, [{ partNumber: 1, etag }]));
    await expect(inA(() => abortImport(ownerOf("zinteg-u-a"), started.jobId))).rejects.toMatchObject({ importCode: "import-active" });
    expect(await status(started.jobId)).toBe("queued");
    await closeActive();
  });

  it("complete dopo un abort concorrente: 409, archivio cancellato, job aborted", async () => {
    const started = await inA(() => startImportUpload(ownerOf("zinteg-u-a"), { size: SIZE, fileName: "a.zip" }));
    const key = `org/${A}/imports/${started.jobId}.zip`;
    const { uploadId } = (await owner.query(`SELECT "uploadId" FROM "ImportJob" WHERE id = $1`, [started.jobId])).rows[0];
    const { etag } = await storage.uploadPart(key, uploadId, 1, Readable.from([Buffer.from("12345")]));
    const original = storage.completeMultipart.bind(storage);
    const spy = vi.spyOn(storage, "completeMultipart").mockImplementation(async (...args) => {
      const r = await original(...args);
      await owner.query(`UPDATE "ImportJob" SET status = 'aborted' WHERE id = $1`, [started.jobId]);
      return r;
    });
    try {
      await expect(inA(() => completeImportUpload(ownerOf("zinteg-u-a"), started.jobId, [{ partNumber: 1, etag }]))).rejects.toMatchObject({ importCode: "import-active" });
    } finally {
      spy.mockRestore();
    }
    expect(await status(started.jobId)).toBe("aborted");
    expect(existsSync(path.join(root, key))).toBe(false);
  });

  it("azienda non vuota: organization-not-empty e nessun job creato", async () => {
    await mkdir(path.join(root, "org", A, "files"), { recursive: true });
    await writeFile(path.join(root, "org", A, "files", "x.txt"), "x");
    const before = (await owner.query(`SELECT count(*)::int AS n FROM "ImportJob" WHERE "organizationId" = $1`, [A])).rows[0].n;
    await expect(inA(() => startImportUpload(ownerOf("zinteg-u-a"), { size: SIZE, fileName: "a.zip" }))).rejects.toMatchObject({ importCode: "organization-not-empty" });
    const after = (await owner.query(`SELECT count(*)::int AS n FROM "ImportJob" WHERE "organizationId" = $1`, [A])).rows[0].n;
    expect(after).toBe(before);
    await rm(path.join(root, "org", A, "files"), { recursive: true, force: true });
  });

  it("interruttore spento a meta' upload: 404 su tutte le funzioni tranne annulla, che resta possibile", async () => {
    const started = await inA(() => startImportUpload(ownerOf("zinteg-u-a"), { size: SIZE, fileName: "a.zip" }));
    await setEnabled(false);
    try {
      await expect(inA(() => presignImportPart(ownerOf("zinteg-u-a"), started.jobId, 1))).rejects.toBeInstanceOf(NotFoundError);
      // Annulla resta permesso a interruttore spento: la pulizia non deve restare bloccata.
      await expect(inA(() => abortImport(ownerOf("zinteg-u-a"), started.jobId))).resolves.toBeDefined();
      await expect(inA(() => getLatestImport(ownerOf("zinteg-u-a")))).rejects.toBeInstanceOf(NotFoundError);
    } finally {
      await setEnabled(true);
    }
    expect(await readdir(path.join(root, ".multipart")).catch(() => [])).toEqual([]);
  });
});

describe("pulizia da ritentare", () => {
  it("con un job di pulizia in sospeso l'azienda non avvia un'altra importazione", async () => {
    await setEnabled(true);
    await closeActive();
    const id = `zinteg-pending-${Date.now()}`;
    await owner.query(
      `INSERT INTO "ImportJob" (id, "organizationId", "requestedById", status, "cleanupPending") VALUES ($1, $2, 'zinteg-u-a', 'failed', true)`,
      [id, A],
    );
    try {
      await expect(inA(() => startImportUpload(ownerOf("zinteg-u-a"), { size: SIZE, fileName: "a.zip" }))).rejects.toMatchObject({ importCode: "cleanup-pending" });
    } finally {
      await owner.query(`DELETE FROM "ImportJob" WHERE id = $1`, [id]);
    }
  });
});
