import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  setOrganizationLimits: vi.fn(async () => ({ usersOverLimit: null })),
  setRegistrationSwitch: vi.fn(async () => undefined),
  saveRegistrationCap: vi.fn(async () => undefined),
  requirePlatformAdmin: vi.fn(async () => ({ id: "a1", email: "a@test.local", name: "A" })),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/platform/as-platform", () => ({ requirePlatformAdmin: m.requirePlatformAdmin }));
vi.mock("@/lib/auth/authorize", () => ({ clientIpFromHeaders: vi.fn(async () => "127.0.0.1") }));
vi.mock("@/modules/totp/totp.service", () => ({ regenerateRecoveryCodes: vi.fn() }));
vi.mock("./platform.service", () => ({
  setOrganizationLimits: m.setOrganizationLimits,
  activateOrganization: vi.fn(),
  changePlan: vi.fn(),
  extendTrial: vi.fn(),
  reactivateOrganization: vi.fn(),
  savePlan: vi.fn(),
  savePlatformSettings: vi.fn(),
  saveRegistrationCap: m.saveRegistrationCap,
  saveRegistrationLegal: vi.fn(),
  setRegistrationSwitch: m.setRegistrationSwitch,
  setSubscriptionNote: vi.fn(),
  suspendOrganization: vi.fn(),
}));

import { saveRegistrationCapAction, setOrganizationLimitsAction, setRegistrationSwitchAction } from "./platform.actions";

function form(fields: Record<string, string | string[]>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
  return f;
}
const base = { organizationId: "org1", reason: "Richiesta del cliente per il test" };

beforeEach(() => {
  m.setOrganizationLimits.mockClear();
  m.setRegistrationSwitch.mockClear();
  m.saveRegistrationCap.mockClear();
});

describe("setOrganizationLimitsAction, modalita' dei moduli", () => {
  it("Solo questi senza nessun modulo: rifiutato, niente salvato", async () => {
    const out = await setOrganizationLimitsAction({}, form({ ...base, modulesMode: "list" }));
    expect(out.error).toBe("Scegli almeno un modulo o usa Come la fascia");
    expect(m.setOrganizationLimits).not.toHaveBeenCalled();
  });

  it("Solo questi con un modulo: salvato con quella lista", async () => {
    const out = await setOrganizationLimitsAction({}, form({ ...base, modulesMode: "list", modules: ["tasks"] }));
    expect(out.ok).toBe(true);
    expect(m.setOrganizationLimits).toHaveBeenCalledWith(
      expect.anything(),
      "org1",
      expect.objectContaining({ modules: ["tasks"] }),
      base.reason,
    );
  });

  it("Come la fascia: modules null", async () => {
    const out = await setOrganizationLimitsAction({}, form({ ...base, modulesMode: "default" }));
    expect(out.ok).toBe(true);
    expect(m.setOrganizationLimits).toHaveBeenCalledWith(expect.anything(), "org1", expect.objectContaining({ modules: null }), base.reason);
  });
});

describe("azioni della registrazione", () => {
  it("un interruttore sconosciuto e' rifiutato prima del servizio", async () => {
    const out = await setRegistrationSwitchAction({}, form({ kind: "sms", enabled: "true", reason: base.reason }));
    expect(out.error).toBe("Interruttore sconosciuto");
    expect(m.setRegistrationSwitch).not.toHaveBeenCalled();
  });

  it("l'email apre la registrazione", async () => {
    await setRegistrationSwitchAction({}, form({ kind: "email", enabled: "true", reason: base.reason }));
    expect(m.setRegistrationSwitch).toHaveBeenLastCalledWith(expect.anything(), "email", true, base.reason);
  });

  it("il tetto non numerico o vuoto e' rifiutato", async () => {
    expect((await saveRegistrationCapAction({}, form({ registrationDailyCap: "venti", reason: base.reason }))).error).toMatch(/numero non valido/);
    expect((await saveRegistrationCapAction({}, form({ registrationDailyCap: "", reason: base.reason }))).error).toBe("Indica il tetto giornaliero");
    expect(m.saveRegistrationCap).not.toHaveBeenCalled();
  });
});
