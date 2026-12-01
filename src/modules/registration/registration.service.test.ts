import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  repo: { accountExists: vi.fn(), hasPendingInvitation: vi.fn(), replacePendingRegistration: vi.fn() },
  rateLimit: vi.fn(),
  sendMail: vi.fn(),
  assertRegistrationOpen: vi.fn(),
  getRegistrationState: vi.fn(),
  verifyCaptcha: vi.fn(),
  isCaptchaEnabled: vi.fn(),
  noteRequestsCap: vi.fn(),
}));
vi.mock("./registration.captcha", () => ({ verifyCaptcha: m.verifyCaptcha, isCaptchaEnabled: m.isCaptchaEnabled }));
vi.mock("./registration.repository", () => m.repo);
vi.mock("./registration.create", async (orig) => ({
  ...(await orig<typeof import("./registration.create")>()),
  noteRegistrationRequestsCapReached: m.noteRequestsCap,
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: m.rateLimit }));
vi.mock("@/modules/mailer/mailer.service", () => ({ sendMail: m.sendMail }));
vi.mock("./registration.settings", async (orig) => ({
  ...(await orig<typeof import("./registration.settings")>()),
  assertRegistrationOpen: m.assertRegistrationOpen,
  getRegistrationState: m.getRegistrationState,
}));

import { requestRegistration } from "./registration.service";
import { RegistrationClosedError } from "./registration.settings";

const valid = { name: "Mario", email: "mario@rossi.it", organizationName: "Acme", invoicingMode: "azienda", acceptTerms: "on", ip: "1.2.3.4" };
const jobs: Array<() => Promise<void>> = [];
const defer = (work: () => Promise<void>) => void jobs.push(work);

beforeEach(() => {
  vi.clearAllMocks();
  jobs.length = 0;
  vi.stubEnv("APP_URL", "https://app.example.it");
  m.assertRegistrationOpen.mockResolvedValue(undefined);
  m.getRegistrationState.mockResolvedValue({ dailyCap: 20, terms: { url: "https://t", version: "v1" }, privacy: { url: "https://p", version: "v2" } });
  m.rateLimit.mockResolvedValue({ ok: true, retryAfterMs: 0 });
  m.verifyCaptcha.mockResolvedValue(true);
  m.isCaptchaEnabled.mockReturnValue(false);
  m.repo.accountExists.mockResolvedValue(false);
  m.repo.hasPendingInvitation.mockResolvedValue(false);
  m.sendMail.mockResolvedValue({ status: "sent", messageId: "m" });
});

describe("requestRegistration", () => {
  it("chiusa: closed, senza toccare limiti ne' ricerche", async () => {
    m.assertRegistrationOpen.mockRejectedValue(new RegistrationClosedError());
    expect(await requestRegistration(valid, defer)).toEqual({ ok: false, reason: "closed" });
    expect(m.rateLimit).not.toHaveBeenCalled();
    expect(m.repo.accountExists).not.toHaveBeenCalled();
  });

  it("campi sbagliati: invalid, prima dei limiti", async () => {
    expect(await requestRegistration({ ...valid, acceptTerms: undefined }, defer)).toEqual({ ok: false, reason: "invalid" });
    expect(m.rateLimit).not.toHaveBeenCalled();
  });

  it("CAPTCHA fallito: esito captcha, prima di limiti e ricerche, senza consumare i contatori", async () => {
    m.verifyCaptcha.mockResolvedValue(false);
    expect(await requestRegistration({ ...valid, captchaToken: "tok" }, defer)).toEqual({ ok: false, reason: "captcha" });
    expect(m.verifyCaptcha).toHaveBeenCalledWith("tok", "1.2.3.4");
    expect(m.rateLimit).not.toHaveBeenCalled();
    expect(m.repo.accountExists).not.toHaveBeenCalled();
    expect(m.repo.hasPendingInvitation).not.toHaveBeenCalled();
    expect(jobs).toHaveLength(0);
  });

  it("CAPTCHA spento: nessun contatore del CAPTCHA", async () => {
    await requestRegistration({ ...valid, captchaToken: "tok" }, defer);
    expect(m.rateLimit.mock.calls.map((c) => c[0])).not.toContain("register:captcha:ip:1.2.3.4");
  });

  it("CAPTCHA acceso: contatore per solo IP, prima della verifica; oltre il limite esito captcha senza rete ne' altri contatori", async () => {
    m.isCaptchaEnabled.mockReturnValue(true);
    m.rateLimit.mockResolvedValueOnce({ ok: false, retryAfterMs: 1 });
    expect(await requestRegistration({ ...valid, captchaToken: "tok" }, defer)).toEqual({ ok: false, reason: "captcha" });
    expect(m.rateLimit).toHaveBeenCalledTimes(1);
    expect(m.rateLimit).toHaveBeenCalledWith("register:captcha:ip:1.2.3.4", 30, 60 * 60 * 1000);
    expect(m.verifyCaptcha).not.toHaveBeenCalled();
    expect(m.repo.accountExists).not.toHaveBeenCalled();
  });

  it("CAPTCHA acceso sotto il limite: verifica e poi i cinque contatori di sempre", async () => {
    m.isCaptchaEnabled.mockReturnValue(true);
    expect(await requestRegistration({ ...valid, captchaToken: "tok" }, defer)).toEqual({ ok: true });
    expect(m.verifyCaptcha).toHaveBeenCalledWith("tok", "1.2.3.4");
    expect(m.rateLimit).toHaveBeenCalledTimes(6);
    expect(m.rateLimit.mock.calls[0]![0]).toBe("register:captcha:ip:1.2.3.4");
    expect(m.rateLimit.mock.calls[1]![0]).toBe("register:ip:1.2.3.4");
  });

  it("CAPTCHA fallito con campi sbagliati: invalid (lo schema viene prima, non dipende dall'indirizzo)", async () => {
    m.verifyCaptcha.mockResolvedValue(false);
    expect(await requestRegistration({ ...valid, acceptTerms: undefined }, defer)).toEqual({ ok: false, reason: "invalid" });
    expect(m.verifyCaptcha).not.toHaveBeenCalled();
  });

  it("CAPTCHA superato: la richiesta prosegue come sempre", async () => {
    expect(await requestRegistration({ ...valid, captchaToken: "tok" }, defer)).toEqual({ ok: true });
    expect(m.rateLimit).toHaveBeenCalledTimes(5);
  });

  it("limite giornaliero per IP: 20 al giorno, e oltre il limite il globale non si consuma", async () => {
    m.rateLimit.mockImplementation(async (key: string) => ({ ok: !key.startsWith("register:ip:day:"), retryAfterMs: 0 }));
    expect(await requestRegistration(valid, defer)).toEqual({ ok: true });
    expect(m.rateLimit).toHaveBeenCalledWith("register:ip:day:1.2.3.4", 20, 24 * 60 * 60 * 1000);
    expect(m.rateLimit.mock.calls.map((c) => c[0])).toContain("register:global:noop");
    expect(m.rateLimit.mock.calls.map((c) => c[0])).not.toContain("register:global:day");
    expect(jobs).toHaveLength(0);
    expect(m.noteRequestsCap).not.toHaveBeenCalled();
  });

  it.each([
    [20, 20],
    [5, 5],
    [1, 1],
  ])("limite giornaliero per IP legato al globale: tetto %i, limite %i", async (dailyCap, expected) => {
    m.getRegistrationState.mockResolvedValue({ dailyCap, terms: { url: "https://t", version: "v1" }, privacy: { url: "https://p", version: "v2" } });
    await requestRegistration(valid, defer);
    expect(m.rateLimit).toHaveBeenCalledWith("register:ip:day:1.2.3.4", expected, 24 * 60 * 60 * 1000);
    expect(m.rateLimit).toHaveBeenCalledWith("register:global:day", dailyCap * 3, 24 * 60 * 60 * 1000);
  });

  it("contatore globale esaurito da chi ha passato i limiti: risposta neutra, nessun invio, segnale differito", async () => {
    m.rateLimit.mockImplementation(async (key: string) => ({ ok: key !== "register:global:day", retryAfterMs: 0 }));
    expect(await requestRegistration(valid, defer)).toEqual({ ok: true });
    expect(m.noteRequestsCap).not.toHaveBeenCalled();
    expect(jobs).toHaveLength(1);
    await jobs[0]!();
    expect(m.noteRequestsCap).toHaveBeenCalledTimes(1);
    expect(m.sendMail).not.toHaveBeenCalled();
    expect(m.repo.replacePendingRegistration).not.toHaveBeenCalled();
  });

  it("limiti per chiamante superati: nessun segnale del globale", async () => {
    m.rateLimit.mockImplementation(async (key: string) => ({ ok: key.startsWith("register:global"), retryAfterMs: 0 }));
    await requestRegistration(valid, defer);
    expect(jobs).toHaveLength(0);
  });

  it("conta sempre cinque limiti (il globale su una chiave senza effetto se IP o email sono superati) e fa sempre le ricerche", async () => {
    m.rateLimit.mockResolvedValueOnce({ ok: false, retryAfterMs: 1 }).mockResolvedValue({ ok: true, retryAfterMs: 0 });
    expect(await requestRegistration(valid, defer)).toEqual({ ok: true });
    expect(m.rateLimit.mock.calls.map((c) => c[0])).toEqual([
      "register:ip:1.2.3.4",
      "register:ip:day:1.2.3.4",
      "register:email:mario@rossi.it",
      "register:email:day:mario@rossi.it",
      "register:global:noop",
    ]);
    expect(m.rateLimit.mock.calls[4]![1]).toBe(60);
    expect(m.repo.accountExists).toHaveBeenCalledTimes(1);
    expect(m.repo.hasPendingInvitation).toHaveBeenCalledTimes(1);
    expect(jobs).toHaveLength(0);
  });

  it("indirizzo nuovo: niente scritto prima del lavoro differito, poi riga con hash e mail", async () => {
    expect(await requestRegistration(valid, defer)).toEqual({ ok: true });
    expect(m.repo.replacePendingRegistration).not.toHaveBeenCalled();
    expect(m.sendMail).not.toHaveBeenCalled();
    await jobs[0]!();
    const arg = m.repo.replacePendingRegistration.mock.calls[0]![0];
    expect(arg).toMatchObject({ email: "mario@rossi.it", termsVersion: "v1", privacyVersion: "v2" });
    const text: string = m.sendMail.mock.calls[0]![0].text;
    const token = /conferma\/([\w-]{43})/.exec(text)![1]!;
    expect(arg.tokenHash).not.toContain(token);
    expect(arg.tokenHash).toHaveLength(64);
  });

  it("un errore del lavoro differito va nel log senza token ne' indirizzo", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    m.repo.replacePendingRegistration.mockRejectedValue(new Error("mario@rossi.it boom"));
    await requestRegistration(valid, defer);
    await jobs[0]!();
    expect(JSON.stringify(log.mock.calls)).not.toContain("mario@rossi.it");
    expect(m.sendMail).not.toHaveBeenCalled();
    log.mockRestore();
  });
});
