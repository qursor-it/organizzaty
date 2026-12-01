import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getEntitlements: vi.fn(),
  getStorageUsedBytes: vi.fn(),
  countActiveSeats: vi.fn(),
  canEditSettings: vi.fn(),
}));

vi.mock("@/lib/organization-context", () => ({ currentOrganizationId: async () => "org-1" }));
vi.mock("./subscription.entitlements", () => ({ getEntitlements: mocks.getEntitlements }));
vi.mock("./subscription.storage", () => ({ getStorageUsedBytes: mocks.getStorageUsedBytes }));
vi.mock("./subscription.users", () => ({ countActiveSeats: mocks.countActiveSeats }));
vi.mock("@/modules/settings/settings.permissions", () => ({ canEditSettings: mocks.canEditSettings }));

import { PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import { getPlanUsage } from "./subscription.usage";

const actor = {} as AuthUser;
const NOW = new Date("2026-10-07T10:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.canEditSettings.mockReturnValue(true);
  mocks.getEntitlements.mockResolvedValue({
    planName: "Team",
    provisional: true,
    state: "trial",
    trialEndsAt: new Date("2026-10-12T10:00:00Z"),
    limits: { storageBytes: 100, users: 10 },
  });
  mocks.getStorageUsedBytes.mockResolvedValue(40);
  mocks.countActiveSeats.mockResolvedValue(3);
});

describe("getPlanUsage", () => {
  it("compone fascia, consumi e giorni di prova rimasti", async () => {
    await expect(getPlanUsage(actor, NOW)).resolves.toEqual({
      planName: "Team",
      provisional: true,
      state: "trial",
      trialEndsAt: new Date("2026-10-12T10:00:00Z"),
      daysLeft: 5,
      storage: { usedBytes: 40, limitBytes: 100 },
      users: { used: 3, limit: 10 },
    });
  });

  it("fuori dalla prova non ci sono giorni", async () => {
    mocks.getEntitlements.mockResolvedValue({
      planName: "Team", provisional: false, state: "active", trialEndsAt: null,
      limits: { storageBytes: null, users: null },
    });
    expect((await getPlanUsage(actor, NOW)).daysLeft).toBeNull();
  });

  it("un member non la vede e non si legge nulla", async () => {
    mocks.canEditSettings.mockReturnValue(false);
    await expect(getPlanUsage(actor, NOW)).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(mocks.getEntitlements).not.toHaveBeenCalled();
  });
});
