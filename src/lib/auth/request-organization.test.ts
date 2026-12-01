import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { state, findUnique, authMock } = vi.hoisted(() => ({
  state: {
    session: null as { user: { id: string; organizationId?: string }; expires?: string } | null,
    outside: false,
    authorization: null as string | null,
    cookies: [] as { name: string; value: string }[],
  },
  findUnique: vi.fn(),
  authMock: vi.fn(),
}));
vi.mock("next/headers", () => ({
  headers: async () => {
    if (state.outside) throw new Error("headers() fuori da una richiesta");
    return new Headers(state.authorization ? { authorization: state.authorization } : {});
  },
  cookies: async () => ({ getAll: () => state.cookies }),
}));
vi.mock("@/auth", () => ({ auth: authMock }));
vi.mock("@/lib/db", () => ({ platformDb: { apiToken: { findUnique } } }));

import { clearRequestOrganizationCache, requestOrganizationId } from "./request-organization";

const COOKIE = "authjs.session-token";
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

beforeEach(() => {
  authMock.mockImplementation(async () => state.session);
});

afterEach(() => {
  vi.useRealTimers();
  authMock.mockReset();
  state.cookies = [];
  state.session = null;
  state.outside = false;
  state.authorization = null;
  findUnique.mockReset();
  clearRequestOrganizationCache();
});

describe("requestOrganizationId", () => {
  it("dalla sessione: l'azienda del JWT, senza query", async () => {
    state.session = { user: { id: "u1", organizationId: "org-jwt" } };
    expect(await requestOrganizationId()).toBe("org-jwt");
  });

  it("senza sessione né token, o fuori da una richiesta: null", async () => {
    expect(await requestOrganizationId()).toBeNull();
    state.outside = true;
    expect(await requestOrganizationId()).toBeNull();
  });

  it("senza sessione, con un Bearer: l'azienda del token, e la seconda volta dalla cache", async () => {
    state.authorization = "Bearer hub_abc123";
    findUnique.mockResolvedValue({ organizationId: "org-token" });
    expect(await requestOrganizationId()).toBe("org-token");
    expect(await requestOrganizationId()).toBe("org-token");
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it("Bearer sconosciuto: null", async () => {
    state.authorization = "Bearer hub_inventato";
    findUnique.mockResolvedValue(null);
    expect(await requestOrganizationId()).toBeNull();
  });

  describe("cache per cookie di sessione", () => {
    function login(value = "cifrato-1", organizationId = "org-jwt", expires = inMinutes(60)) {
      state.cookies = [{ name: COOKIE, value }];
      state.session = { user: { id: "u1", organizationId }, expires };
    }

    it("stesso cookie due volte: auth una volta sola, stessa azienda", async () => {
      login();
      expect(await requestOrganizationId()).toBe("org-jwt");
      expect(await requestOrganizationId()).toBe("org-jwt");
      expect(authMock).toHaveBeenCalledTimes(1);
    });

    it("cookie diverso: auth richiamata, e il risultato è quello del nuovo cookie", async () => {
      login("cifrato-1", "org-a");
      expect(await requestOrganizationId()).toBe("org-a");
      login("cifrato-2", "org-b");
      expect(await requestOrganizationId()).toBe("org-b");
      expect(authMock).toHaveBeenCalledTimes(2);
    });

    it("cookie spezzato (.0 e .1) vale come una chiave sola, in ordine numerico", async () => {
      state.session = { user: { id: "u1", organizationId: "org-jwt" }, expires: inMinutes(60) };
      state.cookies = [
        { name: `${COOKIE}.1`, value: "bbb" },
        { name: `${COOKIE}.0`, value: "aaa" },
      ];
      await requestOrganizationId();
      state.cookies = [
        { name: `${COOKIE}.0`, value: "aaa" },
        { name: `${COOKIE}.1`, value: "bbb" },
      ];
      expect(await requestOrganizationId()).toBe("org-jwt");
      expect(authMock).toHaveBeenCalledTimes(1);
      // Basta cambiare una parte per non avere più un hit.
      state.cookies = [
        { name: `${COOKIE}.0`, value: "aaa" },
        { name: `${COOKIE}.1`, value: "ccc" },
      ];
      await requestOrganizationId();
      expect(authMock).toHaveBeenCalledTimes(2);
    });

    it("cookie con prefisso __Secure- è riconosciuto", async () => {
      state.session = { user: { id: "u1", organizationId: "org-jwt" }, expires: inMinutes(60) };
      state.cookies = [{ name: `__Secure-${COOKIE}`, value: "x" }];
      await requestOrganizationId();
      await requestOrganizationId();
      expect(authMock).toHaveBeenCalledTimes(1);
    });

    it("voce oltre i 5 minuti: auth richiamata", async () => {
      vi.useFakeTimers();
      login();
      await requestOrganizationId();
      vi.advanceTimersByTime(4 * 60_000);
      await requestOrganizationId();
      expect(authMock).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(61_000);
      await requestOrganizationId();
      expect(authMock).toHaveBeenCalledTimes(2);
    });

    it("la scadenza della sessione, se prima dei 5 minuti, limita la voce", async () => {
      vi.useFakeTimers();
      login("cifrato-1", "org-jwt", inMinutes(1));
      await requestOrganizationId();
      vi.advanceTimersByTime(30_000);
      await requestOrganizationId();
      expect(authMock).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(31_000);
      await requestOrganizationId();
      expect(authMock).toHaveBeenCalledTimes(2);
    });

    it("senza cookie: auth chiamata ogni volta, niente cache", async () => {
      state.session = { user: { id: "u1", organizationId: "org-jwt" }, expires: inMinutes(60) };
      await requestOrganizationId();
      await requestOrganizationId();
      expect(authMock).toHaveBeenCalledTimes(2);
    });

    it("sessione senza azienda: non si memorizza", async () => {
      state.cookies = [{ name: COOKIE, value: "vecchio" }];
      state.session = { user: { id: "u1" }, expires: inMinutes(60) };
      expect(await requestOrganizationId()).toBeNull();
      await requestOrganizationId();
      expect(authMock).toHaveBeenCalledTimes(2);
    });
  });
});
