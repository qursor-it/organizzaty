import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  countActiveSeats: vi.fn(),
  getEntitlements: vi.fn(),
}));

vi.mock("@/modules/users/user.repository", () => ({ countActiveSeats: mocks.countActiveSeats }));
vi.mock("./subscription.entitlements", () => ({ getEntitlements: mocks.getEntitlements }));
vi.mock("@/lib/organization-context", () => ({
  withOrganization: async (_id: string, fn: () => Promise<unknown>) => fn(),
}));

import { UserLimitError } from "@/lib/errors";
import { assertUserSeatAvailable } from "./subscription.users";

const limit = (users: number | null) => mocks.getEntitlements.mockResolvedValue({ limits: { users } });

beforeEach(() => vi.clearAllMocks());

describe("assertUserSeatAvailable", () => {
  it("senza limite non conta nemmeno i posti", async () => {
    limit(null);
    await expect(assertUserSeatAvailable("org-1")).resolves.toBeUndefined();
    expect(mocks.countActiveSeats).not.toHaveBeenCalled();
  });

  it("con un posto libero passa", async () => {
    limit(3);
    mocks.countActiveSeats.mockResolvedValue(2);
    await expect(assertUserSeatAvailable("org-1")).resolves.toBeUndefined();
  });

  it("con i posti pieni rifiuta, anche se gli utenti sono gia' oltre il limite", async () => {
    limit(3);
    mocks.countActiveSeats.mockResolvedValue(3);
    await expect(assertUserSeatAvailable("org-1")).rejects.toBeInstanceOf(UserLimitError);
    mocks.countActiveSeats.mockResolvedValue(5);
    await expect(assertUserSeatAvailable("org-1")).rejects.toBeInstanceOf(UserLimitError);
  });

  it("l'errore e' 409 con codice USER_LIMIT_EXCEEDED e dice il limite", async () => {
    limit(2);
    mocks.countActiveSeats.mockResolvedValue(2);
    const e = (await assertUserSeatAvailable("org-1").catch((x: unknown) => x)) as UserLimitError;
    expect(e.httpStatus).toBe(409);
    expect(e.code).toBe("USER_LIMIT_EXCEEDED");
    expect(e.message).toContain("limite di 2 utenti");
    expect(e.details).toEqual({ limit: 2 });
  });
});
