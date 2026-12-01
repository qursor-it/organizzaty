import { describe, expect, it, vi } from "vitest";
import type { PlatformDbClient } from "@/lib/db";
import { enqueueErasureEvent } from "./erasure-ledger";

function fakeTx() {
  const calls: unknown[][] = [];
  const tx = { $executeRaw: vi.fn(async (...args: unknown[]) => (calls.push(args), 1)) };
  return { tx: tx as unknown as PlatformDbClient, calls };
}

describe("enqueueErasureEvent", () => {
  it("accoda un put sotto platform/erasures/ con ON CONFLICT DO NOTHING e solo id opachi", async () => {
    const { tx, calls } = fakeTx();
    await enqueueErasureEvent(tx, { kind: "user", id: "u1", mode: "tombstone", organizationId: "o1", at: new Date("2026-10-20T10:00:00.000Z") });
    const [strings, , key, body] = calls[0] as [string[], string, string, string];
    expect(strings.join("?")).toContain("ON CONFLICT");
    expect(key.startsWith("platform/erasures/")).toBe(true);
    expect(key).toContain("user-tombstone-u1");
    expect(JSON.parse(body)).toEqual({ kind: "user", id: "u1", at: "2026-10-20T10:00:00.000Z", mode: "tombstone", organizationId: "o1" });
    expect(body).not.toMatch(/@/);
  });

  it("omette mode e organizationId se non ci sono", async () => {
    const { tx, calls } = fakeTx();
    await enqueueErasureEvent(tx, { kind: "organization", id: "o9", at: new Date("2026-10-20T10:00:00.000Z") });
    expect(JSON.parse((calls[0] as string[])[3])).toEqual({ kind: "organization", id: "o9", at: "2026-10-20T10:00:00.000Z" });
  });

  it("due uscite della stessa persona da due aziende allo stesso istante hanno chiavi diverse", async () => {
    const { tx, calls } = fakeTx();
    const at = new Date("2026-10-20T10:00:00.000Z");
    await enqueueErasureEvent(tx, { kind: "user", id: "u1", mode: "tombstone", organizationId: "oA", at });
    await enqueueErasureEvent(tx, { kind: "user", id: "u1", mode: "tombstone", organizationId: "oB", at });
    expect((calls[0] as string[])[2]).not.toBe((calls[1] as string[])[2]);
    expect((calls[0] as string[])[2]).toContain("user-tombstone-u1-oA");
  });

  it("un tombstone e un hard con lo stesso istante hanno chiavi diverse", async () => {
    const { tx, calls } = fakeTx();
    const at = new Date("2026-10-20T10:00:00.000Z");
    await enqueueErasureEvent(tx, { kind: "user", id: "u1", mode: "tombstone", at });
    await enqueueErasureEvent(tx, { kind: "user", id: "u1", mode: "hard", at });
    expect((calls[0] as string[])[2]).not.toBe((calls[1] as string[])[2]);
  });
});

describe("flushErasureEvents", () => {
  const row = { id: "r1", op: "put", key: "platform/erasures/2026-10-20T10-00-00-000Z-organization-none-o1.json", body: { kind: "organization", id: "o1" } };

  it("scritto nel bucket toglie la riga, fallito la lascia", async () => {
    const { platformDb } = await import("@/lib/db");
    const deleteMany = vi.fn(async () => ({ count: 1 }));
    const findMany = vi.fn(async () => [row]);
    const orig = (platformDb as unknown as { pendingStorageOp: unknown }).pendingStorageOp;
    (platformDb as unknown as { pendingStorageOp: unknown }).pendingStorageOp = { findMany, deleteMany };
    try {
      const { flushErasureEvents } = await import("./erasure-ledger");
      const ok = { put: vi.fn(async () => undefined) };
      expect(await flushErasureEvents([row.key], ok as never)).toBe(1);
      expect(ok.put).toHaveBeenCalledWith(row.key, expect.any(Buffer), "application/json");
      expect(deleteMany).toHaveBeenCalledTimes(1);

      deleteMany.mockClear();
      const ko = { put: vi.fn(async () => { throw new Error("bucket giu"); }) };
      expect(await flushErasureEvents([row.key], ko as never)).toBe(0);
      expect(deleteMany).not.toHaveBeenCalled();
    } finally {
      (platformDb as unknown as { pendingStorageOp: unknown }).pendingStorageOp = orig;
    }
  });
});

describe("flushErasureEventsAt", () => {
  it("non lancia se il database non risponde e si ferma al primo put fallito", async () => {
    const { platformDb } = await import("@/lib/db");
    const { flushErasureEvents, flushErasureEventsAt } = await import("./erasure-ledger");
    const holder = platformDb as unknown as { pendingStorageOp: unknown };
    const orig = holder.pendingStorageOp;
    const k = (n: string) => `platform/erasures/2026-10-20T10-00-00-000Z-organization-none-${n}.json`;
    try {
      holder.pendingStorageOp = { findMany: vi.fn(async () => { throw new Error("db giu"); }), deleteMany: vi.fn() };
      expect(await flushErasureEventsAt(new Date("2026-10-20T10:00:00.000Z"), { put: vi.fn() } as never)).toBe(0);

      const rows = [k("a"), k("b"), k("c")].map((key, i) => ({ id: `r${i}`, op: "put", key, body: { kind: "organization" } }));
      holder.pendingStorageOp = { findMany: vi.fn(async () => rows), deleteMany: vi.fn() };
      const ko = { put: vi.fn(async () => { throw new Error("bucket giu"); }) };
      expect(await flushErasureEvents(rows.map((r) => r.key), ko as never)).toBe(0);
      expect(ko.put).toHaveBeenCalledTimes(1);
    } finally {
      holder.pendingStorageOp = orig;
    }
  });
});
