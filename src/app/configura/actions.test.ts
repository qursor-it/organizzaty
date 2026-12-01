import { beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";

const m = vi.hoisted(() => ({ needsSetup: vi.fn(), performFirstSetup: vi.fn(), SetupAlreadyDoneError: class extends Error {}, SetupTokenError: class extends Error {} }));
vi.mock("@/modules/setup/setup.service", () => ({
  needsSetup: m.needsSetup,
  performFirstSetup: m.performFirstSetup,
  SetupAlreadyDoneError: m.SetupAlreadyDoneError,
  SetupTokenError: m.SetupTokenError,
}));
vi.mock("@/lib/client-ip", () => ({ clientIpFromHeaders: async () => "9.9.9.9" }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => {
    throw new Error(`REDIRECT ${u}`);
  },
}));

import { RateLimitedError } from "@/lib/errors";
import { performSetupAction } from "./actions";

function form(over: Record<string, string> = {}) {
  const f = new FormData();
  const base = { organizationName: "Acme", name: "Mario", email: "mario@rossi.it", password: "segretissima1" };
  for (const [k, v] of Object.entries({ ...base, ...over })) f.set(k, v);
  return f;
}

beforeEach(() => {
  vi.clearAllMocks();
  m.needsSetup.mockResolvedValue(true);
  m.performFirstSetup.mockResolvedValue({ userId: "u1" });
});

describe("performSetupAction", () => {
  it("se non serve il primo avvio risponde 'gia' configurato' senza chiamare il service", async () => {
    m.needsSetup.mockResolvedValue(false);
    const state = await performSetupAction({}, form());
    expect(state.error).toMatch(/già configurata/);
    expect(m.performFirstSetup).not.toHaveBeenCalled();
  });

  it("con successo chiama il service con l'ip e va in /login", async () => {
    await expect(performSetupAction({}, form())).rejects.toThrow("REDIRECT /login");
    expect(m.performFirstSetup).toHaveBeenCalledWith(
      { organizationName: "Acme", name: "Mario", email: "mario@rossi.it", password: "segretissima1" },
      { ip: "9.9.9.9", token: "" },
    );
  });

  it("passa il codice di configurazione al service", async () => {
    await expect(performSetupAction({}, form({ token: "abc123" }))).rejects.toThrow("REDIRECT /login");
    expect(m.performFirstSetup.mock.calls[0][1]).toEqual({ ip: "9.9.9.9", token: "abc123" });
  });

  it("SetupTokenError diventa un errore sul campo del codice, senza password", async () => {
    m.performFirstSetup.mockRejectedValue(new m.SetupTokenError("Codice di configurazione non valido"));
    const state = await performSetupAction({}, form({ token: "no" }));
    expect(state.fieldErrors?.token).toBe("Codice di configurazione non valido");
    expect(JSON.stringify(state)).not.toContain("segretissima1");
  });

  it("SetupAlreadyDoneError diventa un messaggio", async () => {
    m.performFirstSetup.mockRejectedValue(new m.SetupAlreadyDoneError());
    expect((await performSetupAction({}, form())).error).toMatch(/già configurata/);
  });

  it("il rate limit diventa un messaggio e non rimanda la password", async () => {
    m.performFirstSetup.mockRejectedValue(new RateLimitedError(undefined, 1000));
    const state = await performSetupAction({}, form());
    expect(state.error).toMatch(/Troppi tentativi/);
    expect(JSON.stringify(state)).not.toContain("segretissima1");
  });

  it("gli errori di validazione finiscono nel campo, senza password", async () => {
    m.performFirstSetup.mockRejectedValue(new ZodError([{ code: "custom", path: ["password"], message: "Troppo corta" }]));
    const state = await performSetupAction({}, form());
    expect(state.fieldErrors?.password).toBe("Troppo corta");
    expect(state.values).toEqual({ organizationName: "Acme", name: "Mario", email: "mario@rossi.it" });
    expect(JSON.stringify(state)).not.toContain("segretissima1");
  });
});
