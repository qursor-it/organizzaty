import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ getCurrentUser: vi.fn(), isRegistrationOpen: vi.fn(), getRegistrationState: vi.fn(), siteKey: { value: null as string | null } }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (u: string) => {
    throw new Error(`REDIRECT ${u}`);
  },
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: m.getCurrentUser }));
vi.mock("@/modules/registration/registration.settings", () => ({ isRegistrationOpen: m.isRegistrationOpen, getRegistrationState: m.getRegistrationState }));
vi.mock("./form", () => ({ RegistrationForm: () => null }));
vi.mock("@/modules/registration/registration.captcha", () => ({ captchaSiteKey: () => m.siteKey.value }));

import RegistrationPage from "./page";

const render = async () => JSON.stringify(await RegistrationPage());

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.stubEnv("HUB_CONTACT_EMAIL", "info@qursor.it");
  vi.clearAllMocks();
  m.siteKey.value = null;
  m.getCurrentUser.mockResolvedValue(null);
  m.isRegistrationOpen.mockResolvedValue(true);
  m.getRegistrationState.mockResolvedValue({ terms: { url: "https://t.example/termini", version: "1" }, privacy: { url: "https://t.example/privacy", version: "1" } });
});

describe("pagina /registrati", () => {
  it("chi e' gia' dentro va in /dashboard", async () => {
    m.getCurrentUser.mockResolvedValue({ id: "u1" });
    await expect(render()).rejects.toThrow("REDIRECT /dashboard");
  });

  it("aperta: il modulo con i due link del pannello", async () => {
    const out = await render();
    expect(out).toContain("https://t.example/termini");
    expect(out).toContain("https://t.example/privacy");
    expect(out).not.toContain("non sono ancora aperte");
  });

  it("la chiave del sito arriva al modulo come prop (null se il CAPTCHA e' spento)", async () => {
    expect(await render()).toContain('"captchaSiteKey":null');
    m.siteKey.value = "sito-1x0000";
    expect(await render()).toContain('"captchaSiteKey":"sito-1x0000"');
  });

  it("chiusa e senza HUB_CONTACT_EMAIL: nessun indirizzo e nessun mailto", async () => {
    vi.stubEnv("HUB_CONTACT_EMAIL", "");
    m.isRegistrationOpen.mockResolvedValue(false);
    const out = await render();
    expect(out).toContain("Le registrazioni non sono ancora aperte");
    expect(out).toContain("chi gestisce questa installazione");
    expect(out).not.toContain("mailto:");
    expect(out).not.toContain("@");
  });

  it("chiusa: il messaggio e un indirizzo di contatto, senza modulo", async () => {
    m.isRegistrationOpen.mockResolvedValue(false);
    const out = await render();
    expect(out).toContain("Le registrazioni non sono ancora aperte");
    expect(out).toContain("mailto:info@qursor.it");
    expect(out).not.toContain("t.example");
    expect(m.getRegistrationState).not.toHaveBeenCalled();
  });
});
