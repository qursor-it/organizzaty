import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  confirm: vi.fn(),
  resend: vi.fn(),
  signIn: vi.fn(),
  redirect: vi.fn(),
  getCurrentUser: vi.fn(),
  jobs: [] as Array<() => Promise<void>>,
}));
vi.mock("@/lib/client-ip", () => ({ clientIpFromHeaders: async () => "10.0.0.1" }));
vi.mock("@/modules/registration/registration.service", () => ({ confirmRegistration: m.confirm, resendRegistration: m.resend }));
vi.mock("@/auth", () => ({ signIn: m.signIn }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: m.getCurrentUser }));
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {} }));
vi.mock("next/server", () => ({ after: (work: () => Promise<void>) => void m.jobs.push(work) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    m.redirect(url);
    throw new Error("NEXT_REDIRECT");
  },
}));

import { AuthError } from "next-auth";
import { confirmRegistrationAction, resendRegistrationAction } from "./actions";

function form(values: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}
const base = { token: "tok-segreto", password: "password-lunga", confirm: "password-lunga" };

beforeEach(() => {
  vi.clearAllMocks();
  m.jobs.length = 0;
  m.getCurrentUser.mockResolvedValue(null);
  m.confirm.mockResolvedValue({ ok: true, email: "mario@rossi.it" });
  m.signIn.mockRejectedValue(new Error("NEXT_REDIRECT"));
});

describe("confirmRegistrationAction", () => {
  it("due password diverse: errore nel modulo, il servizio non si chiama", async () => {
    const res = await confirmRegistrationAction({}, form({ ...base, confirm: "altra-password" }));
    expect(res).toEqual({ error: "Le due password non coincidono." });
    expect(m.confirm).not.toHaveBeenCalled();
  });

  it("con una sessione aperta: logged_in, il token non si consuma", async () => {
    m.getCurrentUser.mockResolvedValue({ id: "u1" });
    expect(await confirmRegistrationAction({}, form(base))).toEqual({ failure: "logged_in" });
    expect(m.confirm).not.toHaveBeenCalled();
    expect(m.signIn).not.toHaveBeenCalled();
  });

  it("successo: entra con le credenziali appena scelte e va in /dashboard; il redirect di NextAuth non si inghiotte", async () => {
    await expect(confirmRegistrationAction({}, form(base))).rejects.toThrow("NEXT_REDIRECT");
    expect(m.confirm).toHaveBeenCalledWith({ token: "tok-segreto", password: "password-lunga", ip: "10.0.0.1" });
    expect(m.signIn).toHaveBeenCalledWith("credentials", {
      email: "mario@rossi.it",
      password: "password-lunga",
      redirectTo: "/dashboard",
    });
    expect(m.redirect).not.toHaveBeenCalled();
  });

  it("l'ingresso fallisce (AuthError): va al login con il messaggio dell'account creato", async () => {
    m.signIn.mockRejectedValue(new AuthError("x"));
    await expect(confirmRegistrationAction({}, form(base))).rejects.toThrow("NEXT_REDIRECT");
    expect(m.redirect).toHaveBeenCalledWith("/login?registrato=1");
  });

  it("un errore imprevisto di signIn che non e' AuthError si rilancia", async () => {
    m.signIn.mockRejectedValue(new Error("boom"));
    await expect(confirmRegistrationAction({}, form(base))).rejects.toThrow("boom");
    expect(m.redirect).not.toHaveBeenCalled();
  });

  it("too_many: errore nel modulo, che resta (stesso link, si riprova tra poco)", async () => {
    m.confirm.mockResolvedValue({ ok: false, reason: "too_many" });
    expect(await confirmRegistrationAction({}, form(base))).toEqual({ error: "Troppi tentativi, riprova tra qualche minuto." });
    expect(m.signIn).not.toHaveBeenCalled();
  });

  it("weak: errore nel modulo, che resta", async () => {
    m.confirm.mockResolvedValue({ ok: false, reason: "weak" });
    const res = await confirmRegistrationAction({}, form({ ...base, password: "corta", confirm: "corta" }));
    expect(res).toEqual({ error: "La password deve avere almeno 8 caratteri." });
    expect(m.signIn).not.toHaveBeenCalled();
  });

  it.each(["invalid", "expired", "closed", "cap", "email_taken"] as const)("%s: il modulo lascia il posto al messaggio", async (reason) => {
    m.confirm.mockResolvedValue({ ok: false, reason });
    expect(await confirmRegistrationAction({}, form(base))).toEqual({ failure: reason });
    expect(m.signIn).not.toHaveBeenCalled();
  });

  it("errore del servizio: messaggio generico e il token non finisce nel log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    m.confirm.mockRejectedValue(new Error("db giu tok-segreto"));
    expect(await confirmRegistrationAction({}, form(base))).toEqual({ failure: "error" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("tok-segreto");
    log.mockRestore();
  });

});

describe("resendRegistrationAction", () => {
  it("chiama il servizio col token del campo nascosto; il lavoro passa da after()", async () => {
    m.resend.mockResolvedValue({ ok: true });
    expect(await resendRegistrationAction({}, form({ token: "tok-segreto" }))).toEqual({ resent: true });
    const [token, defer] = m.resend.mock.calls[0]!;
    expect(token).toBe("tok-segreto");
    const work = vi.fn(async () => {});
    defer(work);
    expect(m.jobs).toEqual([work]);
  });

  it("un errore del servizio: stessa risposta neutra, nel log solo il nome", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    m.resend.mockRejectedValue(new Error("db giu tok-segreto"));
    expect(await resendRegistrationAction({}, form({ token: "tok-segreto" }))).toEqual({ resent: true });
    expect(JSON.stringify(log.mock.calls)).not.toContain("tok-segreto");
    log.mockRestore();
  });

});
