import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { disconnectDb, platformDb } from "@/lib/db";
import { enqueueErasureEvent } from "./erasure-ledger";
import { detachLegalAcceptances, legalProofHmac, pruneLegalAcceptances } from "./legal-proof";

/** Prova staccata e registro in coda sul database vero: solo righe create dal test, ripulite alla fine. */
const tag = randomUUID().slice(0, 8);
const OLD_KEY = process.env.EMAIL_ENCRYPTION_KEY;
const userIds: string[] = [];
const opKeys: string[] = [];

beforeAll(() => {
  process.env.EMAIL_ENCRYPTION_KEY = randomBytes(32).toString("base64");
});

afterEach(async () => {
  await platformDb.legalAcceptance.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.pendingStorageOp.deleteMany({ where: { key: { in: opKeys } } });
  userIds.length = 0;
  opKeys.length = 0;
});

afterAll(async () => {
  if (OLD_KEY === undefined) delete process.env.EMAIL_ENCRYPTION_KEY;
  else process.env.EMAIL_ENCRYPTION_KEY = OLD_KEY;
  await disconnectDb();
});

function newUserId() {
  const id = `zinteg-lp-${tag}-${randomUUID().slice(0, 6)}`;
  userIds.push(id);
  return id;
}

async function accept(userId: string) {
  await platformDb.legalAcceptance.createMany({
    data: [
      { userId, document: "terms", version: "1", acceptedAt: new Date("2026-01-01T00:00:00Z"), source: "registration" },
      { userId, document: "privacy", version: "1", acceptedAt: new Date("2026-01-01T00:00:00Z"), source: "registration" },
    ],
  });
}

describe("detachLegalAcceptances", () => {
  it("stacca con l'HMAC e la scadenza, e la seconda chiamata non cambia nulla", async () => {
    const userId = newUserId();
    await accept(userId);
    const t0 = new Date("2026-10-20T10:00:00Z");
    expect(await detachLegalAcceptances(platformDb, userId, "Mario@Example.com", 120, t0)).toBe(2);
    const first = await platformDb.legalAcceptance.findMany({ where: { userId } });
    expect(first).toHaveLength(2);
    for (const r of first) {
      expect(r.emailHmac).toBe(legalProofHmac("mario@example.com").hmac);
      expect(r.emailHmacKeyVersion).toBe(1);
      expect(r.detachedAt).toEqual(t0);
      expect(r.retainUntil).toEqual(new Date("2036-10-20T10:00:00Z"));
    }
    const t1 = new Date("2027-03-01T00:00:00Z");
    expect(await detachLegalAcceptances(platformDb, userId, `ex-${userId}@invalid`, 120, t1)).toBe(0);
    const second = await platformDb.legalAcceptance.findMany({ where: { userId } });
    for (const r of second) {
      const before = first.find((f) => f.id === r.id)!;
      expect(r.retainUntil).toEqual(before.retainUntil);
      expect(r.emailHmac).toBe(before.emailHmac);
    }
  });
});

describe("pruneLegalAcceptances", () => {
  it("toglie solo le scadute", async () => {
    const expired = newUserId();
    const alive = newUserId();
    const open = newUserId();
    await accept(expired);
    await accept(alive);
    await accept(open);
    const now = new Date("2026-10-20T10:00:00Z");
    await platformDb.legalAcceptance.updateMany({ where: { userId: expired }, data: { retainUntil: new Date("2026-10-19T00:00:00Z") } });
    await platformDb.legalAcceptance.updateMany({ where: { userId: alive }, data: { retainUntil: new Date("2026-10-21T00:00:00Z") } });
    await pruneLegalAcceptances(now);
    expect(await platformDb.legalAcceptance.count({ where: { userId: expired } })).toBe(0);
    expect(await platformDb.legalAcceptance.count({ where: { userId: alive } })).toBe(2);
    expect(await platformDb.legalAcceptance.count({ where: { userId: open } })).toBe(2);
  });
});

describe("enqueueErasureEvent", () => {
  it("accoda una volta e un secondo accodamento della stessa chiave non fa fallire la transazione", async () => {
    const id = `zinteg-ev-${tag}`;
    const at = new Date("2026-10-20T10:00:00Z");
    await platformDb.$transaction(async (tx) => {
      await enqueueErasureEvent(tx, { kind: "user", id, mode: "tombstone", organizationId: "org-opaca", at });
      await enqueueErasureEvent(tx, { kind: "user", id, mode: "tombstone", organizationId: "org-opaca", at });
    });
    const rows = await platformDb.pendingStorageOp.findMany({ where: { key: { startsWith: "platform/erasures/" }, body: { path: ["id"], equals: id } } });
    opKeys.push(...rows.map((r) => r.key));
    expect(rows).toHaveLength(1);
    expect(rows[0].op).toBe("put");
    expect(rows[0].body).toEqual({ kind: "user", id, at: at.toISOString(), mode: "tombstone", organizationId: "org-opaca" });
  });
});
