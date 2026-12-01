import { beforeEach, describe, expect, it, vi } from "vitest";
import type { JWT } from "next-auth/jwt";

const { organizationOfUser } = vi.hoisted(() => ({ organizationOfUser: vi.fn() }));
const { recordLastLogin } = vi.hoisted(() => ({ recordLastLogin: vi.fn() }));
vi.mock("./last-login", () => ({ recordLastLogin }));
vi.mock("./member", () => ({ organizationOfUser }));

import { jwtCallback, sessionCallback } from "./jwt-callbacks";

beforeEach(() => vi.clearAllMocks());

describe("callback jwt: secondo passo", () => {
  const user = { id: "u1", role: "owner", organizationId: "org1" } as never;

  it("dal provider totp: mfa true e mfaAt", async () => {
    const token = await jwtCallback({ token: {} as JWT, user, account: { provider: "totp" } });
    expect(token["mfa"]).toBe(true);
    expect(typeof token["mfaAt"]).toBe("number");
    expect(token).toMatchObject({ id: "u1", role: "owner", organizationId: "org1" });
    expect(typeof token["loginAt"]).toBe("number");
  });

  it("dalle credenziali: niente mfa", async () => {
    expect((await jwtCallback({ token: {} as JWT, user, account: { provider: "credentials" } }))["mfa"]).toBeUndefined();
  });

  it("al login scrive lastLoginAt, e al rinnovo del cookie no", async () => {
    await jwtCallback({ token: {} as JWT, user, account: { provider: "credentials" } });
    expect(recordLastLogin).toHaveBeenCalledWith("u1");
    recordLastLogin.mockClear();
    await jwtCallback({ token: { id: "u1", organizationId: "org1" } as JWT });
    expect(recordLastLogin).not.toHaveBeenCalled();
  });
});

describe("callback jwt", () => {
  it("una sessione aperta prima di A2 (id, niente azienda) prende l'azienda dalla membership", async () => {
    organizationOfUser.mockResolvedValue("org-membership");
    const token = await jwtCallback({ token: { id: "u1", role: "admin" } as JWT });
    expect(token["organizationId"]).toBe("org-membership");
    expect(organizationOfUser).toHaveBeenCalledWith("u1");
  });

  it("un token che ha già l'azienda non si tocca e non fa query", async () => {
    const token = await jwtCallback({ token: { id: "u1", role: "admin", organizationId: "org-jwt" } as JWT });
    expect(token["organizationId"]).toBe("org-jwt");
    expect(organizationOfUser).not.toHaveBeenCalled();
  });

  it("al login con le credenziali l'azienda arriva dall'utente", async () => {
    const token = await jwtCallback({
      token: {} as JWT,
      user: { id: "u1", role: "owner", organizationId: "org-login" } as never,
    });
    expect(token).toMatchObject({ id: "u1", role: "owner", organizationId: "org-login" });
    expect(organizationOfUser).not.toHaveBeenCalled();
  });

  it("al login scrive l'istante di login; i rinnovi successivi non lo cambiano", async () => {
    const first = await jwtCallback({
      token: {} as JWT,
      user: { id: "u1", role: "owner", organizationId: "org" } as never,
    });
    expect(typeof first["loginAt"]).toBe("number");
    const renewed = await jwtCallback({ token: { ...first, iat: 999_999 } as JWT });
    expect(renewed["loginAt"]).toBe(first["loginAt"]);
  });

  it("una sessione senza istante di login non se ne vede assegnare uno al rinnovo", async () => {
    const token = await jwtCallback({ token: { id: "u1", role: "admin", organizationId: "org" } as JWT });
    expect(token["loginAt"]).toBeUndefined();
  });

  it("la sessione espone l'istante di login come issuedAt", () => {
    const session = sessionCallback({ session: { user: {} } as never, token: { id: "u1", loginAt: 1234 } as JWT });
    expect(session.user.issuedAt).toBe(1234);
    const old = sessionCallback({ session: { user: {} } as never, token: { id: "u1" } as JWT });
    expect(old.user.issuedAt).toBeUndefined();
  });
});
