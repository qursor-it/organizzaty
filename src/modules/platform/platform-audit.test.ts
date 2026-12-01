import { describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";

vi.mock("@/lib/db", () => ({ platformDb: {} }));

import { recordPlatformAudit, stripSecretKeys, writePlatformAudit, type PlatformAuditClient } from "./platform-audit";

const actor = { id: "u1", email: "admin@example.com", name: "Admin" } as PlatformAdminActor;

function fakeClient(fail = false) {
  const create = vi.fn<(args: { data: Record<string, unknown> }) => Promise<object>>(async () => {
    if (fail) throw new Error("db giu'");
    return {};
  });
  return { create, client: { platformAuditLog: { create } } as unknown as PlatformAuditClient };
}

describe("stripSecretKeys", () => {
  it("toglie a ogni livello le chiavi con un nome da segreto", () => {
    expect(
      stripSecretKeys({ a: 1, passwordHash: "x", nested: { apiKey: "k", ok: [{ token: "t", v: 2 }] }, when: new Date(0) }),
    ).toEqual({ a: 1, nested: { ok: [{ v: 2 }] }, when: new Date(0) });
  });
});

describe("recordPlatformAudit", () => {
  it("scrive una riga con l'attore e senza segreti in before/after", async () => {
    const { create, client } = fakeClient();
    await recordPlatformAudit(
      { actor, action: "plan.changed", organizationId: "o1", entityType: "T", entityId: "e1", reason: "perche'", before: { secret: 1, a: 1 }, after: { a: 2 } },
      client,
    );
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      data: {
        actorUserId: "u1",
        actorEmail: "admin@example.com",
        action: "plan.changed",
        organizationId: "o1",
        entityType: "T",
        entityId: "e1",
        reason: "perche'",
        before: { a: 1 },
        after: { a: 2 },
      },
    });
  });

  it("azione di sistema: attore nullo, before/after assenti", async () => {
    const { create, client } = fakeClient();
    await recordPlatformAudit({ actor: null, action: "plan.changed", entityType: "T", entityId: "e" }, client);
    const data = create.mock.calls[0][0].data;
    expect(data).toMatchObject({ actorUserId: null, actorEmail: null, organizationId: null, reason: null });
    expect(data.before).toBeUndefined();
  });

  it("before nullo diventa NULL del database", async () => {
    const { create, client } = fakeClient();
    await recordPlatformAudit({ actor: null, action: "plan.changed", entityType: "T", entityId: "e", before: null }, client);
    expect(create.mock.calls[0][0].data.before).toBe(Prisma.DbNull);
  });

  it("la versione stretta propaga l'errore, quella best effort no", async () => {
    const { client } = fakeClient(true);
    const entry = { actor: null, action: "plan.changed", entityType: "T", entityId: "e" } as const;
    await expect(recordPlatformAudit(entry, client)).rejects.toThrow("db giu'");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(writePlatformAudit(entry, client)).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
