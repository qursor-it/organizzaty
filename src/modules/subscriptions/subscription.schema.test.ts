import { describe, expect, it } from "vitest";
import { organizationOverridesSchema, planLimitsSchema, platformSettingsSchema } from "./subscription.schema";

describe("planLimitsSchema", () => {
  it("accetta interi >= 0 e null (nessun limite)", () => {
    expect(planLimitsSchema.parse({ storageLimitBytes: 0, userLimit: null })).toEqual({
      storageLimitBytes: 0,
      userLimit: null,
    });
  });
  it("rifiuta negativi (anche -1), decimali, non finiti e campi sconosciuti", () => {
    for (const bad of [-1, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60]) {
      expect(() => planLimitsSchema.parse({ storageLimitBytes: bad })).toThrow();
      expect(() => planLimitsSchema.parse({ userLimit: bad })).toThrow();
    }
    expect(() => planLimitsSchema.parse({ prezzo: 10 })).toThrow();
  });
});

describe("organizationOverridesSchema", () => {
  it("-1 e 'unlimited' diventano 'unlimited', null torna alla fascia", () => {
    expect(organizationOverridesSchema.parse({ storageBytes: -1, users: null })).toEqual({
      storageBytes: "unlimited",
      users: null,
    });
    expect(organizationOverridesSchema.parse({ users: "unlimited" })).toEqual({ users: "unlimited" });
  });
  it("rifiuta gli altri negativi e i decimali", () => {
    for (const bad of [-2, -5, 0.5]) {
      expect(() => organizationOverridesSchema.parse({ users: bad })).toThrow();
      expect(() => organizationOverridesSchema.parse({ storageBytes: bad })).toThrow();
    }
  });
});

describe("platformSettingsSchema", () => {
  it("giorni interi >= 1", () => {
    expect(platformSettingsSchema.parse({ trialDays: 30, lockedDeleteDays: 90 })).toEqual({
      trialDays: 30,
      lockedDeleteDays: 90,
    });
  });
  it("cancellazioni (C2): ripensamento da 7, blocco da 30, interruttori booleani, chiavi sconosciute no", () => {
    expect(platformSettingsSchema.parse({ deletionGraceDays: 7, lockedDeleteDays: 30, legalAcceptanceRetentionMonths: 120 })).toEqual({
      deletionGraceDays: 7,
      lockedDeleteDays: 30,
      legalAcceptanceRetentionMonths: 120,
    });
    expect(platformSettingsSchema.parse({ deletionRunEnabled: true, autoDeleteLocked: false })).toEqual({ deletionRunEnabled: true, autoDeleteLocked: false });
    for (const bad of [{ deletionGraceDays: 6 }, { lockedDeleteDays: 29 }, { legalAcceptanceRetentionMonths: 0 }, { deletionRunEnabled: "true" }, { deletionRunEnabledSince: new Date() }]) {
      expect(() => platformSettingsSchema.parse(bad)).toThrow();
    }
  });
  it("giorni interi >= 1 (segue)", () => {
    for (const bad of [0, -3, 1.5]) {
      expect(() => platformSettingsSchema.parse({ trialDays: bad })).toThrow();
      expect(() => platformSettingsSchema.parse({ lockedDeleteDays: bad })).toThrow();
    }
  });
});
