import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { UnauthorizedError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";

/**
 * Le rotte dell'upload dell'importazione: servizio e database veri, storage su disco in una cartella
 * temporanea; si finge solo `requireUser`. Con DATABASE_URL_APP il client e' hub_app (RLS accesa).
 */
let root = "";
let storage: LocalFileStorageProvider;
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/storage", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/storage")>();
  return { ...original, createStorageProvider: () => storage };
});

import { requireUser } from "@/lib/auth";
import { GET as latest, POST as start } from "./route";
import { POST as parts } from "./[id]/parts/route";
import { PUT as putPart } from "./[id]/parts/[n]/route";
import { POST as complete } from "./[id]/complete/route";
import { POST as abort } from "./[id]/abort/route";

const A = "zinteg-rt-a";
const B = "zinteg-rt-b";
const UA = "zinteg-ru-a";
const UB = "zinteg-ru-b";
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
let previousEnabled: boolean | null | undefined;

const user = (id: string, organizationId: string) =>
  ({ id, name: "Prova", email: `${id}@test.local`, role: "owner", isActive: true, isServiceAccount: false, organizationId, moduleAccess: {}, via: "ui" }) as never;
const come = <T>(org: string, fn: () => Promise<T>): Promise<T> => {
  vi.mocked(requireUser).mockResolvedValue(org === A ? user(UA, A) : user(UB, B));
  return withOrganization(org, fn);
};
const ctx = (id: string, n = "1") => ({ params: Promise.resolve({ id, n }) });
const json = (body: unknown) =>
  new Request("http://test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) as never;
const empty = () => new Request("http://test/x", { method: "POST" }) as never;
const put = (len: string) => new Request("http://test/x", { method: "PUT", body: "12345", headers: { "content-length": len } }) as never;
const setEnabled = (v: boolean) => db.query(`UPDATE "PlatformSettings" SET "importEnabled" = $1 WHERE id = 'platform'`, [v]);
const startA = async () => (await (await come(A, () => start(json({ size: 5, fileName: "a.zip" })))).json()).data.jobId as string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "import-rt-"));
  storage = new LocalFileStorageProvider(root);
  await db.connect();
  for (const id of [A, B]) {
    await db.query(`INSERT INTO "Organization" (id, name, "updatedAt") VALUES ($1, 'ZInteg Rt', now()) ON CONFLICT DO NOTHING`, [id]);
    await db.query(
      `INSERT INTO "Subscription" (id, "organizationId", "planId", status, "storageLimitBytesOverride", "userLimitOverride", "updatedAt")
       SELECT $1, $2, p.id, 'active', -1, -1, now() FROM "Plan" p WHERE p.key = 'team' ON CONFLICT DO NOTHING`,
      [`sub-${id}`, id],
    );
    invalidateEntitlements(id);
  }
  for (const u of [UA, UB]) {
    await db.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ($1, 'Prova', $2, now()) ON CONFLICT DO NOTHING`, [u, `${u}@test.local`]);
  }
  const row = await db.query(`SELECT "importEnabled" FROM "PlatformSettings" WHERE id = 'platform'`);
  previousEnabled = row.rows[0]?.importEnabled ?? null;
  if (previousEnabled === null) await db.query(`INSERT INTO "PlatformSettings" (id, "updatedAt") VALUES ('platform', now())`);
  await setEnabled(true);
}, 60_000);

afterAll(async () => {
  if (typeof previousEnabled === "boolean") await setEnabled(previousEnabled);
  else if (previousEnabled === null) await db.query(`DELETE FROM "PlatformSettings" WHERE id = 'platform'`);
  await db.query(`DELETE FROM "AuditLog" WHERE "organizationId" = ANY($1)`, [[A, B]]);
  await db.query(`DELETE FROM "ImportJob" WHERE "organizationId" = ANY($1)`, [[A, B]]);
  await db.query(`DELETE FROM "Subscription" WHERE "organizationId" = ANY($1)`, [[A, B]]);
  await db.query(`DELETE FROM "Organization" WHERE id = ANY($1)`, [[A, B]]);
  await db.query(`DELETE FROM "User" WHERE id LIKE 'zinteg-ru-%'`);
  await db.end();
  await rm(root, { recursive: true, force: true });
});

describe("rotte dell'upload dell'importazione", () => {
  it("senza sessione: 401", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    expect((await withOrganization(A, () => start(json({ size: 5, fileName: "a.zip" })))).status).toBe(401);
    expect((await withOrganization(A, () => latest())).status).toBe(401);
  });

  it("flusso su disco: start 201, parts -> URL dell'app, PUT -> etag, complete -> queued, errori con importCode", async () => {
    const res = await come(A, () => start(json({ size: 5, fileName: "a.zip" })));
    expect(res.status).toBe(201);
    const { jobId } = (await res.json()).data;

    const p = await come(A, () => parts(json({ partNumber: 1 }), ctx(jobId)));
    expect((await p.json()).data).toEqual({ url: `/api/v1/import/${jobId}/parts/1`, method: "PUT" });

    const again = await come(A, () => start(json({ size: 5, fileName: "b.zip" })));
    expect(again.status).toBe(409);
    expect((await again.json()).error).toMatchObject({ code: "CONFLICT", importCode: "import-active" });

    expect((await come(A, () => complete(json({ parts: [] }), ctx(jobId)))).status).toBe(400);

    const up = await come(A, () => putPart(put("5"), ctx(jobId, "1")));
    expect(up.status).toBe(200);
    const { etag } = (await up.json()).data;

    const wrong = await come(A, () => complete(json({ parts: [{ partNumber: 1, etag }, { partNumber: 2, etag }] }), ctx(jobId)));
    expect(wrong.status).toBe(400);

    const done = await come(A, () => complete(json({ parts: [{ partNumber: 1, etag }] }), ctx(jobId)));
    expect(done.status).toBe(200);
    expect((await done.json()).data.job.status).toBe("queued");
    expect((await (await come(A, () => latest())).json()).data.job.id).toBe(jobId);
    await db.query(`UPDATE "ImportJob" SET status = 'aborted' WHERE id = $1`, [jobId]);
  });

  it("PUT sopra il tetto o senza Content-Length: rifiutato prima di leggere il corpo", async () => {
    const jobId = await startA();
    const read = vi.fn(() => new ReadableStream());
    const big = await come(A, () =>
      putPart({ headers: new Headers({ "content-length": String(200 * 1024 * 1024) }), get body() { return read(); } } as never, ctx(jobId)),
    );
    expect(big.status).toBe(413);
    expect((await big.json()).error.message).toContain("troppo grande");
    const noLength = await come(A, () => putPart({ headers: new Headers(), get body() { return read(); } } as never, ctx(jobId)));
    expect(noLength.status).toBe(411);
    expect(read).not.toHaveBeenCalled();
    await come(A, () => abort(empty(), ctx(jobId)));
  });

  it("l'owner di B su un job di A: 404 su parts, PUT, complete e abort", async () => {
    const jobId = await startA();
    expect((await come(B, () => parts(json({ partNumber: 1 }), ctx(jobId)))).status).toBe(404);
    expect((await come(B, () => putPart(put("5"), ctx(jobId)))).status).toBe(404);
    expect((await come(B, () => complete(json({ parts: [{ partNumber: 1, etag: "x" }] }), ctx(jobId)))).status).toBe(404);
    expect((await come(B, () => abort(empty(), ctx(jobId)))).status).toBe(404);
    expect((await come(A, () => abort(empty(), ctx(jobId)))).status).toBe(200);
  });

  it("interruttore spento: 404 su tutte le rotte tranne annulla, che resta possibile per l'owner", async () => {
    const jobId = await startA();
    await setEnabled(false);
    try {
      expect((await come(A, () => start(json({ size: 5, fileName: "a.zip" })))).status).toBe(404);
      expect((await come(A, () => latest())).status).toBe(404);
      expect((await come(A, () => parts(json({ partNumber: 1 }), ctx(jobId)))).status).toBe(404);
      expect((await come(A, () => putPart(put("5"), ctx(jobId)))).status).toBe(404);
      expect((await come(A, () => complete(json({ parts: [{ partNumber: 1, etag: "x" }] }), ctx(jobId)))).status).toBe(404);
      // Annulla resta permesso: la pulizia deve restare possibile anche a interruttore spento.
      expect((await come(B, () => abort(empty(), ctx(jobId)))).status).toBe(404);
      expect((await come(A, () => abort(empty(), ctx(jobId)))).status).toBe(200);
    } finally {
      await setEnabled(true);
    }
  });
});
