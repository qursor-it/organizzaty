import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findSubscriptionWithPlan: vi.fn(),
}));

vi.mock("./subscription.repository", () => ({
  findSubscriptionWithPlan: mocks.findSubscriptionWithPlan,
}));

import { ENTITLEMENTS_TTL_MS, getEntitlements, invalidateEntitlements } from "./subscription.entitlements";

const now = new Date("2026-10-07T12:00:00Z");

function sub(overrides: Record<string, unknown> = {}, plan: Record<string, unknown> = {}) {
  return {
    status: "active",
    trialEndsAt: null,
    currentPeriodEndsAt: null,
    storageLimitBytesOverride: null,
    userLimitOverride: null,
    plan: {
      key: "team",
      name: "Team",
      provisional: true,
      storageLimitBytes: BigInt(10737418240),
      userLimit: 10,
      modules: [],
      allModules: true,
      ...plan,
    },
    ...overrides,
  };
}

beforeEach(() => {
  // Questi controlli valgono per il servizio ospitato da Qursor.
  vi.stubEnv("ORGANIZZATY_HOSTED", "true");
  invalidateEntitlements();
  mocks.findSubscriptionWithPlan.mockReset();
});

describe("getEntitlements: limiti", () => {
  it("senza override valgono i valori della fascia, con fonte plan", async () => {
    mocks.findSubscriptionWithPlan.mockResolvedValue(sub());
    const e = await getEntitlements("org", now);
    expect(e.limits).toEqual({ storageBytes: 10737418240, users: 10 });
    expect(e.limitSource).toEqual({ storageBytes: "plan", users: "plan" });
    expect(e.planKey).toBe("team");
    expect(e.provisional).toBe(true);
  });

  it("l'override vince sulla fascia", async () => {
    mocks.findSubscriptionWithPlan.mockResolvedValue(
      sub({ storageLimitBytesOverride: BigInt(20000000000), userLimitOverride: 25 }),
    );
    const e = await getEntitlements("org", now);
    expect(e.limits).toEqual({ storageBytes: 20000000000, users: 25 });
    expect(e.limitSource).toEqual({ storageBytes: "override", users: "override" });
  });

  it("override -1 = nessun limite (null), con fonte override", async () => {
    mocks.findSubscriptionWithPlan.mockResolvedValue(
      sub({ storageLimitBytesOverride: BigInt(-1), userLimitOverride: -1 }),
    );
    const e = await getEntitlements("org", now);
    expect(e.limits).toEqual({ storageBytes: null, users: null });
    expect(e.limitSource).toEqual({ storageBytes: "override", users: "override" });
  });

  it("override null = vale la fascia", async () => {
    mocks.findSubscriptionWithPlan.mockResolvedValue(sub({ userLimitOverride: null }));
    expect((await getEntitlements("org", now)).limits.users).toBe(10);
  });

  it("fascia con null = nessun limite, fonte plan", async () => {
    mocks.findSubscriptionWithPlan.mockResolvedValue(
      sub({}, { storageLimitBytes: null, userLimit: null }),
    );
    const e = await getEntitlements("org", now);
    expect(e.limits).toEqual({ storageBytes: null, users: null });
    expect(e.limitSource.users).toBe("plan");
  });
});

describe("getEntitlements: moduli e stato", () => {
  it("modules e' null se la fascia ha allModules, altrimenti l'elenco", async () => {
    mocks.findSubscriptionWithPlan.mockResolvedValue(sub());
    expect((await getEntitlements("a", now)).modules).toBeNull();
    mocks.findSubscriptionWithPlan.mockResolvedValue(sub({}, { allModules: false, modules: ["clients", "tasks"] }));
    expect((await getEntitlements("b", now)).modules).toEqual(["clients", "tasks"]);
  });

  it("lo stato nasce dalle date e writable lo segue", async () => {
    const ieri = new Date(now.getTime() - 86_400_000);
    mocks.findSubscriptionWithPlan.mockResolvedValue(sub({ status: "trial", trialEndsAt: ieri }));
    const e = await getEntitlements("org", now);
    expect(e.state).toBe("locked");
    expect(e.lockedSince).toEqual(ieri);
    expect(e.writable).toBe(false);

    invalidateEntitlements();
    mocks.findSubscriptionWithPlan.mockResolvedValue(sub());
    const attivo = await getEntitlements("org", now);
    expect(attivo.state).toBe("active");
    expect(attivo.writable).toBe(true);
  });

  it("la scadenza dentro la finestra della cache non ritarda: lo stato si ricalcola a ogni lettura", async () => {
    const tra5s = new Date(now.getTime() + 5_000);
    mocks.findSubscriptionWithPlan.mockResolvedValue(sub({ status: "trial", trialEndsAt: tra5s }));
    expect((await getEntitlements("org", now)).state).toBe("trial");
    expect((await getEntitlements("org", new Date(now.getTime() + 6_000))).state).toBe("locked");
    expect(mocks.findSubscriptionWithPlan).toHaveBeenCalledTimes(1);
  });

  it("un'azienda senza abbonamento e' un errore esplicito", async () => {
    mocks.findSubscriptionWithPlan.mockResolvedValue(null);
    await expect(getEntitlements("org-senza", now)).rejects.toThrow("Abbonamento mancante per l'azienda org-senza");
  });
});

describe("getEntitlements: cache", () => {
  it("la seconda chiamata entro 15 secondi non rilegge", async () => {
    mocks.findSubscriptionWithPlan.mockResolvedValue(sub());
    await getEntitlements("org", now);
    await getEntitlements("org", new Date(now.getTime() + ENTITLEMENTS_TTL_MS - 1));
    expect(mocks.findSubscriptionWithPlan).toHaveBeenCalledTimes(1);
  });

  it("dopo 15 secondi (orologio vero) rilegge", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(now);
      mocks.findSubscriptionWithPlan.mockResolvedValue(sub());
      await getEntitlements("org", now);
      vi.setSystemTime(new Date(now.getTime() + ENTITLEMENTS_TTL_MS));
      await getEntitlements("org", now);
      expect(mocks.findSubscriptionWithPlan).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("un `now` nel futuro non rende la cache eterna", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(now);
      mocks.findSubscriptionWithPlan.mockResolvedValue(sub());
      await getEntitlements("org", new Date("2126-01-01T00:00:00Z"));
      vi.setSystemTime(new Date(now.getTime() + ENTITLEMENTS_TTL_MS));
      await getEntitlements("org", now);
      expect(mocks.findSubscriptionWithPlan).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("invalidateEntitlements(org) forza la rilettura di quell'azienda soltanto", async () => {
    mocks.findSubscriptionWithPlan.mockResolvedValue(sub());
    await getEntitlements("a", now);
    await getEntitlements("b", now);
    invalidateEntitlements("a");
    await getEntitlements("a", now);
    await getEntitlements("b", now);
    expect(mocks.findSubscriptionWithPlan).toHaveBeenCalledTimes(3);
  });

  it("invalidateEntitlements() senza argomento svuota tutto", async () => {
    mocks.findSubscriptionWithPlan.mockResolvedValue(sub());
    await getEntitlements("a", now);
    await getEntitlements("b", now);
    invalidateEntitlements();
    await getEntitlements("a", now);
    await getEntitlements("b", now);
    expect(mocks.findSubscriptionWithPlan).toHaveBeenCalledTimes(4);
  });
});

describe("getEntitlements: override dei moduli", () => {
  const ristretta = { allModules: false, modules: ["tasks"] };

  it("con [] vale la fascia", async () => {
    mocks.findSubscriptionWithPlan.mockResolvedValue(sub({ modulesOverride: [] }, ristretta));
    expect((await getEntitlements("org", now)).modules).toEqual(["tasks"]);
  });

  it('con ["*"] una fascia ristretta da tutti i moduli', async () => {
    mocks.findSubscriptionWithPlan.mockResolvedValue(sub({ modulesOverride: ["*"] }, ristretta));
    expect((await getEntitlements("org", now)).modules).toBeNull();
  });

  it("con un elenco vale l'elenco", async () => {
    mocks.findSubscriptionWithPlan.mockResolvedValue(sub({ modulesOverride: ["quotes", "tasks"] }, ristretta));
    expect((await getEntitlements("org", now)).modules).toEqual(["quotes", "tasks"]);
  });
});
