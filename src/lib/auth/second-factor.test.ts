import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ hasConfirmedTotp: vi.fn(), isPlatformAdmin: vi.fn() }));
vi.mock("@/modules/totp/totp.service", () => ({ hasConfirmedTotp: m.hasConfirmedTotp }));
vi.mock("@/lib/platform/platform-admin", () => ({ isPlatformAdmin: m.isPlatformAdmin }));
vi.mock("next/headers", () => ({ headers: vi.fn(), cookies: vi.fn() }));
vi.mock("@/modules/users/user.service", () => ({ login: vi.fn(), loadLoginUser: vi.fn() }));

import { requiredSecondFactor } from "./second-factor";

beforeEach(() => {
  vi.resetAllMocks();
  m.hasConfirmedTotp.mockResolvedValue(false);
  m.isPlatformAdmin.mockResolvedValue(false);
});

describe("requiredSecondFactor", () => {
  it("TOTP confermato: verify", async () => {
    m.hasConfirmedTotp.mockResolvedValue(true);
    expect(await requiredSecondFactor("u1")).toBe("verify");
  });

  it("amministratore senza TOTP: enroll", async () => {
    m.isPlatformAdmin.mockResolvedValue(true);
    expect(await requiredSecondFactor("u1")).toBe("enroll");
  });

  it("tutti gli altri: niente secondo passo", async () => {
    expect(await requiredSecondFactor("u1")).toBeNull();
  });
});
