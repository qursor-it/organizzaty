import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.fn();
vi.mock("@/lib/db", () => ({
  prisma: { auditLog: { findMany: (...a: unknown[]) => findMany(...a), count: async () => 1 } },
}));

import { list } from "./audit.repository";

function riga(over: Record<string, unknown>) {
  return {
    id: "a1",
    userId: null,
    user: null,
    action: "client.updated",
    entityType: "Client",
    entityId: "c1",
    before: null,
    after: null,
    channel: null,
    ipAddress: null,
    userAgent: null,
    createdAt: new Date("2001-01-01T00:00:00Z"),
    ...over,
  };
}

async function nomeAutore(over: Record<string, unknown>) {
  findMany.mockResolvedValueOnce([riga(over)]);
  const res = await list({ page: 1, pageSize: 10 });
  return res.items[0].userName;
}

describe("audit: nome dell'autore", () => {
  beforeEach(() => findMany.mockReset());

  it("utente leggibile: il suo nome", async () => {
    expect(await nomeAutore({ userId: "u1", user: { name: "Mario Rossi" } })).toBe("Mario Rossi");
  });

  it("userId ma utente non leggibile: Ex membro", async () => {
    expect(await nomeAutore({ userId: "u1", user: null })).toBe("Ex membro");
  });

  it("operatore del supporto senza userId: il nome dell'operatore", async () => {
    expect(
      await nomeAutore({ action: "support.session_started", after: { operatorName: "Operatrice" } }),
    ).toBe("Operatrice");
  });

  it("riga di supporto con userId e utente non leggibile: l'operatore si legge solo senza userId, quindi Ex membro", async () => {
    expect(
      await nomeAutore({
        userId: "u1",
        user: null,
        action: "support.session_started",
        after: { operatorName: "Operatrice" },
      }),
    ).toBe("Ex membro");
  });

  it("utente con nome vuoto: Ex membro", async () => {
    expect(await nomeAutore({ userId: "u1", user: { name: "" } })).toBe("Ex membro");
  });

  it("nessun utente e nessun operatore (sistema): null", async () => {
    expect(await nomeAutore({})).toBeNull();
  });
});
