import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signSupportCookie } from "./support.cookie";
import { SUPPORT_COOKIE } from "./support.constants";

/**
 * Se i controlli della sessione di supporto vanno in errore (database giu', rete), una richiesta con
 * un cookie valido per firma resta in SOLA LETTURA: la sessione puo' cadere, non diventare scrivibile.
 * Un cookie che non regge per firma, invece, non e' nostro e non cambia niente.
 */

const SECRET = "segreto-failclosed";
const jar = vi.hoisted(() => new Map<string, string>());
const grant = vi.hoisted(() => ({ fail: true }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    has: (name: string) => jar.has(name),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (name: string) => void jar.delete(name),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/platform/as-platform", () => ({
  checkPlatformAdmin: async () => ({ id: "a1", name: "Admin", email: "a@test.local" }),
}));
vi.mock("./support.platform.repository", () => ({
  findActiveGrant: async () => {
    if (grant.fail) throw new Error("database non raggiungibile");
    return null;
  },
  isSupportEnabledFor: async () => true,
}));
vi.mock("./support.session.repository", () => ({ findOrganizationName: async () => "Cliente", hasSessionEnd: async () => false }));
vi.mock("./support.session.service", () => ({ recordSessionEnd: async () => {} }));

import { isReadOnlyContext } from "@/lib/organization-context";
import { requestAccessMode } from "@/lib/auth/request-organization";
import { clearSupportCache, resolveSupportSession, resolveSupportState } from "./support.session";

const live = () =>
  signSupportCookie({ adminId: "a1", organizationId: "o1", grantId: "g1", sid: "s1", exp: Date.now() + 3_600_000 }, SECRET);

beforeAll(() => {
  process.env.AUTH_SECRET = SECRET;
});
beforeEach(() => {
  // Questi controlli valgono per il servizio ospitato da Qursor.
  vi.stubEnv("ORGANIZZATY_HOSTED", "true");
  jar.clear();
  grant.fail = true;
  clearSupportCache();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("sessione di supporto: gli errori nei controlli falliscono chiusi", () => {
  it("cookie valido per firma e controllo in errore: nessuna sessione ma sola lettura", async () => {
    jar.set(SUPPORT_COOKIE, live());
    expect(await resolveSupportSession()).toBeNull();
    expect(await resolveSupportState()).toEqual({ session: null, failed: true });
    expect(await requestAccessMode()).toBe("support");
    expect(await isReadOnlyContext()).toBe(true);
  });

  it("l'errore non resta in cache: al ritorno del database il consenso revocato da' null senza sola lettura forzata", async () => {
    jar.set(SUPPORT_COOKIE, live());
    expect((await resolveSupportState()).failed).toBe(true);
    grant.fail = false; // consenso non piu' valido: la sessione cade, non e' un errore
    expect(await resolveSupportState()).toEqual({ session: null, failed: false });
    expect(await isReadOnlyContext()).toBe(false);
  });

  it("cookie con firma sbagliata: non e' nostro, nessuna sola lettura", async () => {
    jar.set(SUPPORT_COOKIE, `${live().split(".")[0]}.${"A".repeat(43)}`);
    expect(await resolveSupportState()).toEqual({ session: null, failed: false });
    expect(await isReadOnlyContext()).toBe(false);
  });

  it("senza cookie niente cambia", async () => {
    expect(await resolveSupportState()).toEqual({ session: null, failed: false });
    expect(await isReadOnlyContext()).toBe(false);
  });
});
