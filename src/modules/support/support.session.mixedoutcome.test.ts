import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signSupportCookie } from "./support.cookie";
import { SUPPORT_COOKIE } from "./support.constants";

/**
 * Route handler e server action non memoizzano `cache()`: il controllo di supporto puo' dare esiti
 * diversi nella stessa richiesta. Attore e azienda devono comunque tornare dallo stesso esito: con
 * il primo controllo in errore e il secondo riuscito non si costruisce l'amministratore owner della
 * sua azienda (attore) con in mano l'azienda del cliente.
 */

const SECRET = "segreto-misto";
const jar = vi.hoisted(() => new Map<string, string>());
const grant = vi.hoisted(() => ({ failNext: 0 }));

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
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
vi.mock("@/auth", () => ({
  auth: async () => ({ user: { id: "a1", organizationId: "org-admin" }, expires: new Date(Date.now() + 3_600_000).toISOString() }),
}));
vi.mock("@/lib/platform/as-platform", () => ({
  checkPlatformAdmin: async () => ({ id: "a1", name: "Admin", email: "a@test.local" }),
}));
vi.mock("./support.platform.repository", () => ({
  findActiveGrant: async () => {
    if (grant.failNext > 0) {
      grant.failNext -= 1;
      throw new Error("database non raggiungibile");
    }
    return { id: "g1", expiresAt: new Date(Date.now() + 3_600_000) };
  },
  isSupportEnabledFor: async () => true,
}));
vi.mock("./support.session.repository", () => ({ findOrganizationName: async () => "Cliente", hasSessionEnd: async () => false }));
vi.mock("./support.session.service", () => ({ recordSessionEnd: async () => {} }));
vi.mock("@/lib/auth/member", () => ({
  findActiveMember: async () => ({ role: "owner", isActive: true, moduleAccess: [], user: { id: "a1", name: "Admin", email: "a@test.local" } }),
  findDisabledModules: async () => [],
}));
vi.mock("@/modules/subscriptions/subscription.entitlements", () => ({ getEntitlements: async () => ({ modules: null }) }));

import { getCurrentUser } from "@/lib/auth";
import { requestOrganizationId } from "@/lib/auth/request-organization";
import { clearSupportCache } from "./support.session";

const live = () =>
  signSupportCookie({ adminId: "a1", organizationId: "o1", grantId: "g1", sid: "s1", exp: Date.now() + 3_600_000 }, SECRET);

beforeAll(() => {
  process.env.AUTH_SECRET = SECRET;
});
beforeEach(() => {
  // Questi controlli valgono per il servizio ospitato da Qursor.
  vi.stubEnv("ORGANIZZATY_HOSTED", "true");
  jar.clear();
  grant.failNext = 0;
  clearSupportCache();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("sessione di supporto: attore e azienda dallo stesso esito", () => {
  it("primo controllo in errore e secondo riuscito: nessun attore, nessun ripiego su auth()", async () => {
    jar.set(SUPPORT_COOKIE, live());
    grant.failNext = 1;
    expect(await getCurrentUser()).toBeNull();
  });

  it("controllo in errore: nessuna azienda, ne' quella dell'amministratore", async () => {
    jar.set(SUPPORT_COOKIE, live());
    grant.failNext = 1;
    expect(await requestOrganizationId()).toBeNull();
  });

  it("controllo riuscito: attore di supporto e azienda del cliente", async () => {
    jar.set(SUPPORT_COOKIE, live());
    expect((await getCurrentUser())?.via).toBe("support");
    expect(await requestOrganizationId()).toBe("o1");
  });
});
