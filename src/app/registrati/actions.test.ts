import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ requestRegistration: vi.fn(), jobs: [] as Array<() => Promise<void>> }));
vi.mock("@/modules/registration/registration.service", () => ({ requestRegistration: m.requestRegistration }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "9.9.9.9, 10.0.0.1" }) }));
vi.mock("next/server", () => ({ after: (work: () => Promise<void>) => void m.jobs.push(work) }));

import { requestRegistrationAction } from "./actions";

function form(over: Record<string, string> = {}) {
  const f = new FormData();
  const base: Record<string, string> = { name: "Mario", email: "mario@rossi.it", organizationName: "Acme", invoicingMode: "azienda", acceptTerms: "on" };
  for (const [k, v] of Object.entries({ ...base, ...over })) f.set(k, v);
  return f;
}

beforeEach(() => {
  vi.clearAllMocks();
  m.jobs.length = 0;
  m.requestRegistration.mockResolvedValue({ ok: true });
});

describe("requestRegistrationAction", () => {
  it("passa i campi e il primo IP, e il lavoro differito passa da after()", async () => {
    expect(await requestRegistrationAction({}, form())).toEqual({ sent: true });
    const [input, defer] = m.requestRegistration.mock.calls[0]!;
    expect(input).toMatchObject({ name: "Mario", email: "mario@rossi.it", organizationName: "Acme", invoicingMode: "azienda", acceptTerms: "on", ip: "9.9.9.9" });
    const work = vi.fn(async () => {});
    defer(work);
    expect(m.jobs).toEqual([work]);
  });

  it("la risposta non dipende dall'indirizzo: stessa forma per ogni esito ok", async () => {
    const a = await requestRegistrationAction({}, form({ email: "nuovo@rossi.it" }));
    const b = await requestRegistrationAction({}, form({ email: "esistente@rossi.it" }));
    expect(a).toEqual(b);
  });

  it("chiusa: closed; campi sbagliati: un errore senza dettagli sull'indirizzo", async () => {
    m.requestRegistration.mockResolvedValueOnce({ ok: false, reason: "closed" });
    expect(await requestRegistrationAction({}, form())).toEqual({ closed: true });
    m.requestRegistration.mockResolvedValueOnce({ ok: false, reason: "invalid" });
    const r = await requestRegistrationAction({}, form());
    expect(r.error).toBeTruthy();
    expect(r.sent).toBeUndefined();
    expect(r.values).toEqual({ name: "Mario", email: "mario@rossi.it", organizationName: "Acme", invoicingMode: "azienda" });
    expect(JSON.stringify(r)).not.toContain("acceptTerms");
  });

  it("passa il token del widget al servizio", async () => {
    await requestRegistrationAction({}, form({ "cf-turnstile-response": "tok-xyz" }));
    expect(m.requestRegistration.mock.calls[0]![0]).toMatchObject({ captchaToken: "tok-xyz" });
  });

  it("CAPTCHA fallito: messaggio dedicato, campi conservati, ne' closed ne' sent", async () => {
    m.requestRegistration.mockResolvedValueOnce({ ok: false, reason: "captcha" });
    const r = await requestRegistrationAction({}, form());
    expect(r.error).toBe("Verifica non riuscita, riprova");
    expect(r.captchaFailed).toBe(true);
    expect(r.closed).toBeUndefined();
    expect(r.sent).toBeUndefined();
    expect(r.values).toEqual({ name: "Mario", email: "mario@rossi.it", organizationName: "Acme", invoicingMode: "azienda" });
  });
});
