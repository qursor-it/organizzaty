import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  requireUser: vi.fn(),
  signOut: vi.fn(),
  beginEnrollment: vi.fn(),
  confirmEnrollment: vi.fn(),
  regenerateRecoveryCodes: vi.fn(),
  disableTotp: vi.fn(),
}));
vi.mock("@/auth", () => ({ signOut: m.signOut }));
vi.mock("@/lib/auth", () => ({ requireUser: m.requireUser }));
vi.mock("@/lib/auth/authorize", () => ({ clientIpFromHeaders: async () => "203.0.113.9" }));
vi.mock("@/modules/totp/totp.service", () => ({
  beginEnrollment: m.beginEnrollment,
  confirmEnrollment: m.confirmEnrollment,
  regenerateRecoveryCodes: m.regenerateRecoveryCodes,
  disableTotp: m.disableTotp,
}));

import { ConflictError, PermissionDeniedError, RateLimitedError, ValidationError } from "@/lib/errors";
import { beginTotpEnrollmentAction, confirmTotpEnrollmentAction, disableTotpAction, regenerateTotpCodesAction } from "./totp-actions";

const ME = { id: "u1", email: "me@example.com", via: "ui", isServiceAccount: false };
const CODE_ERROR = "Codice non valido o troppi tentativi";

function form(fields: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

beforeEach(() => {
  m.requireUser.mockResolvedValue(ME);
});
afterEach(() => vi.resetAllMocks());

describe("chi agisce e' sempre l'utente della sessione", () => {
  it("un userId (o un'email) forgiato nel modulo e' ignorato: il servizio vede solo l'id dell'attore", async () => {
    m.disableTotp.mockResolvedValue(undefined);
    await disableTotpAction({}, form({ code: "123456", userId: "altro-utente", email: "altro@example.com" }));
    expect(m.disableTotp).toHaveBeenCalledWith("u1", "totp", "123456", "203.0.113.9");

    m.regenerateRecoveryCodes.mockResolvedValue(["AAAAA-BBBBB"]);
    await regenerateTotpCodesAction({}, form({ code: "123456", userId: "altro-utente" }));
    expect(m.regenerateRecoveryCodes).toHaveBeenCalledWith("u1", { code: "123456" }, { ip: "203.0.113.9" });

    m.confirmEnrollment.mockResolvedValue({ recoveryCodes: ["AAAAA-BBBBB"] });
    await confirmTotpEnrollmentAction({}, form({ code: "123456", userId: "altro-utente" }));
    expect(m.confirmEnrollment).toHaveBeenCalledWith("u1", "123456", { ip: "203.0.113.9" });

    m.beginEnrollment.mockResolvedValue({ secret: "S", qrSvg: "<svg/>", uri: "otpauth://x" });
    await beginTotpEnrollmentAction();
    expect(m.beginEnrollment).toHaveBeenCalledWith("u1", "me@example.com");
  });

  it.each([
    ["sessione di supporto", { ...ME, via: "support" }],
    ["token API", { ...ME, via: "api" }],
    ["connettore", { ...ME, via: "mcp" }],
    ["account macchina", { ...ME, isServiceAccount: true }],
  ])("%s: ogni azione rifiuta e il servizio non viene toccato", async (_n, actor) => {
    m.requireUser.mockResolvedValue(actor);
    const out = [
      await beginTotpEnrollmentAction(),
      await confirmTotpEnrollmentAction({}, form({ code: "123456" })),
      await regenerateTotpCodesAction({}, form({ code: "123456" })),
      await disableTotpAction({}, form({ code: "123456" })),
    ];
    for (const o of out) expect(o.error).toBe("Operazione non consentita da questa sessione");
    expect(m.beginEnrollment).not.toHaveBeenCalled();
    expect(m.confirmEnrollment).not.toHaveBeenCalled();
    expect(m.regenerateRecoveryCodes).not.toHaveBeenCalled();
    expect(m.disableTotp).not.toHaveBeenCalled();
    expect(m.signOut).not.toHaveBeenCalled();
  });

});

describe("disattivazione", () => {
  it("il tipo di codice si capisce dalla forma", async () => {
    m.disableTotp.mockResolvedValue(undefined);
    await disableTotpAction({}, form({ code: "ABCDE-FGHIJ" }));
    expect(m.disableTotp).toHaveBeenLastCalledWith("u1", "recovery", "ABCDE-FGHIJ", "203.0.113.9");
  });

  it("riuscita: esce (tutte le sessioni sono chiuse) e torna al login con il messaggio", async () => {
    m.disableTotp.mockResolvedValue(undefined);
    await disableTotpAction({}, form({ code: "123456" }));
    expect(m.signOut).toHaveBeenCalledWith({ redirectTo: "/login?totpDisattivato=1" });
  });

  it("codice errato e blocco: lo stesso messaggio, nessuna uscita", async () => {
    m.disableTotp.mockRejectedValueOnce(new ValidationError("Codice non valido"));
    expect(await disableTotpAction({}, form({ code: "000000" }))).toEqual({ error: CODE_ERROR });
    m.disableTotp.mockRejectedValueOnce(new RateLimitedError());
    expect(await disableTotpAction({}, form({ code: "000000" }))).toEqual({ error: CODE_ERROR });
    expect(m.signOut).not.toHaveBeenCalled();
  });

  it("amministratore: il messaggio applicativo, non quello generico", async () => {
    m.disableTotp.mockRejectedValue(new PermissionDeniedError("Per gli amministratori della piattaforma il codice a due passaggi è obbligatorio"));
    expect((await disableTotpAction({}, form({ code: "123456" }))).error).toContain("obbligatorio");
    expect(m.signOut).not.toHaveBeenCalled();
  });

  it("un errore imprevisto non rivela niente", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.disableTotp.mockRejectedValue(new Error("connessione a postgres://segreto rifiutata"));
    const out = await disableTotpAction({}, form({ code: "123456" }));
    expect(out.error).toBe("Operazione non riuscita");
    expect(JSON.stringify(out)).not.toContain("postgres");
  });
});

describe("attivazione e rigenerazione", () => {
  it("la conferma restituisce i codici una volta; la seconda scheda trova lo stato cambiato", async () => {
    m.confirmEnrollment.mockResolvedValueOnce({ recoveryCodes: ["AAAAA-BBBBB"] });
    expect(await confirmTotpEnrollmentAction({}, form({ code: "123456" }))).toEqual({ recoveryCodes: ["AAAAA-BBBBB"] });
    m.confirmEnrollment.mockRejectedValueOnce(new ConflictError("Il secondo fattore è già attivo"));
    expect(await confirmTotpEnrollmentAction({}, form({ code: "123456" }))).toEqual({ error: "Il secondo fattore è già attivo" });
  });

  it("la rigenerazione con un codice errato non restituisce codici", async () => {
    m.regenerateRecoveryCodes.mockRejectedValue(new ValidationError("Codice non valido"));
    expect(await regenerateTotpCodesAction({}, form({ code: "000000" }))).toEqual({ error: CODE_ERROR });
  });
});
