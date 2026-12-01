import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ rateLimit: vi.fn(), hashPassword: vi.fn(), transaction: vi.fn() }));
vi.mock("@/lib/db", () => ({ platformDb: { $transaction: m.transaction } }));
vi.mock("@/lib/auth/password", () => ({ hashPassword: m.hashPassword }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: m.rateLimit }));
vi.mock("@/lib/organization-context", () => ({ withOrganization: (_id: string, fn: () => unknown) => fn() }));
vi.mock("@/modules/audit/audit.service", () => ({ writeAuditLog: vi.fn() }));

import { RateLimitedError } from "@/lib/errors";
import { SetupTokenError, checkSetupToken, performFirstSetup, setupTokenRequired } from "./setup.service";

const input = { organizationName: "Acme", name: "Mario", email: "mario@rossi.it", password: "segretissima1" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("ORGANIZZATY_HOSTED", "");
  m.rateLimit.mockResolvedValue({ ok: true });
  m.hashPassword.mockResolvedValue("hash");
  m.transaction.mockRejectedValue(new Error("TX"));
});
afterEach(() => vi.unstubAllEnvs());

describe("codice di configurazione", () => {
  it("senza codice configurato non e' richiesto e ogni valore passa", () => {
    vi.stubEnv("HUB_SETUP_TOKEN", "  ");
    expect(setupTokenRequired()).toBe(false);
    expect(checkSetupToken("")).toBe(true);
    expect(checkSetupToken("qualunque")).toBe(true);
  });

  it("con il codice configurato accetta solo quello giusto", () => {
    vi.stubEnv("HUB_SETUP_TOKEN", " abc123 ");
    expect(setupTokenRequired()).toBe(true);
    expect(checkSetupToken("abc123")).toBe(true);
    expect(checkSetupToken("abc124")).toBe(false);
    expect(checkSetupToken("")).toBe(false);
  });

  it("performFirstSetup rifiuta codice mancante o sbagliato prima di calcolare l'hash", async () => {
    vi.stubEnv("HUB_SETUP_TOKEN", "abc123");
    await expect(performFirstSetup(input, { ip: "1.1.1.1" })).rejects.toThrow(SetupTokenError);
    await expect(performFirstSetup(input, { ip: "1.1.1.1", token: "no" })).rejects.toThrow("Codice di configurazione non valido");
    expect(m.hashPassword).not.toHaveBeenCalled();
    expect(m.transaction).not.toHaveBeenCalled();
  });

  it("il codice sbagliato conta nel rate limit, che resta il primo controllo", async () => {
    vi.stubEnv("HUB_SETUP_TOKEN", "abc123");
    await expect(performFirstSetup(input, { ip: "1.1.1.1", token: "no" })).rejects.toThrow(SetupTokenError);
    expect(m.rateLimit).toHaveBeenCalledTimes(1);
    m.rateLimit.mockResolvedValue({ ok: false, retryAfterMs: 5 });
    await expect(performFirstSetup(input, { ip: "1.1.1.1", token: "abc123" })).rejects.toThrow(RateLimitedError);
  });

  it("con il codice giusto va avanti fino alla transazione", async () => {
    vi.stubEnv("HUB_SETUP_TOKEN", "abc123");
    await expect(performFirstSetup(input, { ip: "1.1.1.1", token: "abc123" })).rejects.toThrow("TX");
    expect(m.hashPassword).toHaveBeenCalled();
  });

  it("senza codice configurato il primo avvio va avanti anche senza token", async () => {
    vi.stubEnv("HUB_SETUP_TOKEN", "");
    await expect(performFirstSetup(input, { ip: "1.1.1.1" })).rejects.toThrow("TX");
  });
});
