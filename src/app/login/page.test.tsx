import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ dropDeadSupportCookie: vi.fn(), getCurrentUser: vi.fn(), isRegistrationOpen: vi.fn(), needsSetup: vi.fn() }));
vi.mock("@/modules/setup/setup.service", () => ({ needsSetup: m.needsSetup }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); } }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: m.getCurrentUser }));
vi.mock("@/modules/support/support.stale", () => ({ dropDeadSupportCookie: m.dropDeadSupportCookie }));
vi.mock("@/modules/registration/registration.settings", () => ({ isRegistrationOpen: m.isRegistrationOpen }));
vi.mock("./login-form", () => ({ LoginForm: () => null }));

import LoginPage from "./page";

async function render(searchParams: Record<string, string>) {
  return JSON.stringify(await LoginPage({ searchParams: Promise.resolve(searchParams) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  m.getCurrentUser.mockResolvedValue(null);
  m.isRegistrationOpen.mockResolvedValue(false);
  m.needsSetup.mockResolvedValue(false);
});

describe("pagina di accesso: primo avvio", () => {
  it("senza utenti nel database manda a /configura", async () => {
    m.needsSetup.mockResolvedValue(true);
    await expect(render({})).rejects.toThrow("REDIRECT /configura");
  });

  it("con utenti mostra l'accesso", async () => {
    expect(await render({})).toContain("accountCreated");
  });
});

describe("pagina di accesso: disattivazione del codice a due passaggi", () => {
  it("con totpDisattivato=1 passa il messaggio al modulo e il parametro sopravvive alla pulizia del cookie di supporto", async () => {
    expect(await render({ totpDisattivato: "1" })).toContain('"totpDisabled":true');
    expect(m.dropDeadSupportCookie).toHaveBeenCalledWith("/login?totpDisattivato=1");
  });

  it("senza il parametro, o con un altro valore, nessun messaggio", async () => {
    expect(await render({})).toContain('"totpDisabled":false');
    expect(m.dropDeadSupportCookie).toHaveBeenLastCalledWith("/login");
    expect(await render({ totpDisattivato: "0" })).toContain('"totpDisabled":false');
  });

  it("convive con gli altri messaggi", async () => {
    const text = await render({ reimpostata: "1", totpDisattivato: "1" });
    expect(text).toContain('"passwordChanged":true');
    expect(text).toContain('"totpDisabled":true');
  });
});

describe("pagina di accesso: account creato con la registrazione", () => {
  it("con registrato=1 mostra 'Account creato, accedi' e il parametro sopravvive alla pulizia del cookie di supporto", async () => {
    expect(await render({ registrato: "1" })).toContain('"accountCreated":true');
    expect(m.dropDeadSupportCookie).toHaveBeenCalledWith("/login?registrato=1");
  });

  it("senza il parametro nessun messaggio", async () => {
    expect(await render({})).toContain('"accountCreated":false');
  });
});

describe("pagina di accesso: uscita dall'azienda", () => {
  it("con uscito=1 passa il messaggio e il parametro sopravvive alla pulizia del cookie di supporto", async () => {
    expect(await render({ uscito: "1" })).toContain('"leftOrganization":true');
    expect(m.dropDeadSupportCookie).toHaveBeenCalledWith("/login?uscito=1");
  });

  it("con uscito=2 il messaggio dice che l'account resta", async () => {
    const html = await render({ uscito: "2" });
    expect(html).toContain('"leftOrganization":true');
    expect(html).toContain('"accountKept":true');
  });

  it("senza il parametro nessun messaggio", async () => {
    expect(await render({})).toContain('"leftOrganization":false');
  });
});

describe("pagina di accesso: link per creare un account", () => {
  it("lo propone solo con la registrazione aperta", async () => {
    expect(await render({})).toContain('"signupOpen":false');
    m.isRegistrationOpen.mockResolvedValue(true);
    expect(await render({})).toContain('"signupOpen":true');
  });

  it("se la lettura dell'interruttore fallisce, il login resta: niente link e nessun errore", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    m.isRegistrationOpen.mockRejectedValue(new Error("database giu"));
    expect(await render({})).toContain('"signupOpen":false');
    expect(err).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });

});
