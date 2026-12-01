import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { auth, findAdminState } = vi.hoisted(() => ({ auth: vi.fn(), findAdminState: vi.fn() }));
vi.mock("@/auth", () => ({ auth }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/modules/platform/platform.repository", () => ({ platformRepository: { findAdminState } }));

import { asPlatform, PLATFORM_SESSION_MAX_HOURS, requirePlatformAdmin } from "./as-platform";

const HOUR = 3_600_000;
const now = Date.now();

function session(overrides: Record<string, unknown> = {}) {
  return { user: { id: "u1", mfa: true, issuedAt: now - HOUR, ...overrides } };
}
function state(overrides: Record<string, unknown> = {}) {
  return {
    id: "u1",
    email: "admin@example.com",
    name: "Admin",
    isActive: true,
    deletedAt: null,
    passwordChangedAt: null,
    totpConfirmedAt: new Date(now - 2 * HOUR),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue(session());
  findAdminState.mockResolvedValue(state());
});

describe("requirePlatformAdmin", () => {
  it("ammette un amministratore con TOTP verificato", async () => {
    await expect(requirePlatformAdmin()).resolves.toMatchObject({ id: "u1", email: "admin@example.com" });
  });

  it.each([
    ["nessuna sessione", () => auth.mockResolvedValue(null)],
    ["sessione senza utente (Bearer o token MCP: auth() non li vede)", () => auth.mockResolvedValue({})],
    ["JWT senza mfa", () => auth.mockResolvedValue(session({ mfa: undefined }))],
    ["mfa falso", () => auth.mockResolvedValue(session({ mfa: false }))],
    ["login senza data", () => auth.mockResolvedValue(session({ issuedAt: undefined }))],
    [
      "sessione piu' vecchia di 12 ore",
      () => auth.mockResolvedValue(session({ issuedAt: now - (PLATFORM_SESSION_MAX_HOURS + 1) * HOUR })),
    ],
    ["utente normale (senza riga PlatformAdmin)", () => findAdminState.mockResolvedValue(null)],
    ["TOTP non confermato", () => findAdminState.mockResolvedValue(state({ totpConfirmedAt: null }))],
    [
      "TOTP rifatto dopo il login",
      () => findAdminState.mockResolvedValue(state({ totpConfirmedAt: new Date(now - HOUR / 2) })),
    ],
    ["utente disattivato", () => findAdminState.mockResolvedValue(state({ isActive: false }))],
    ["utente cancellato", () => findAdminState.mockResolvedValue(state({ deletedAt: new Date() }))],
    [
      "password cambiata dopo il login",
      () => findAdminState.mockResolvedValue(state({ passwordChangedAt: new Date(now - HOUR / 2) })),
    ],
  ])("404 per: %s", async (_name, arrange) => {
    arrange();
    await expect(requirePlatformAdmin()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("non legge getCurrentUser: solo auth()", async () => {
    const src = readFileSync(join(__dirname, "as-platform.ts"), "utf8");
    expect(src).not.toMatch(/import[^;]*(getCurrentUser|resolveApiUser|resolveMcpTokenUser|api-token)/);
    expect(src).toMatch(/import \{ auth \} from "@\/auth"/);
  });
});

describe("asPlatform", () => {
  it("passa il repository alla funzione", async () => {
    const admin = await requirePlatformAdmin();
    await expect(asPlatform(admin, async (repo) => repo.findAdminState)).resolves.toBe(findAdminState);
  });
});

describe("confini del repository dei metadati", () => {
  const ALLOWED = new Set([
    "organization",
    "subscription",
    "plan",
    "platformSettings",
    "membership",
    "user",
    "platformAdmin",
    "userTotp",
    "platformAuditLog",
    "pendingRegistration",
  ]);

  it("nomina solo modelli di metadati", () => {
    const src = readFileSync(join(__dirname, "../../modules/platform/platform.repository.ts"), "utf8");
    const used = [...src.matchAll(/platformDb\.(\w+)/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(0);
    for (const model of used) expect(ALLOWED.has(model), model).toBe(true);
  });

  it("di PendingRegistration il pannello legge solo il numero, mai email o token", () => {
    const src = readFileSync(join(__dirname, "../../modules/platform/platform.repository.ts"), "utf8");
    const calls = [...src.matchAll(/platformDb\.pendingRegistration\.(\w+)/g)].map((m) => m[1]);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c === "count")).toBe(true);
  });

  it("nessun file di src/modules/users nomina PlatformAdmin", () => {
    const dir = join(__dirname, "../../modules/users");
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts"))) {
      expect(readFileSync(join(dir, f), "utf8"), f).not.toMatch(/platformAdmin|PlatformAdmin/);
    }
  });
});
