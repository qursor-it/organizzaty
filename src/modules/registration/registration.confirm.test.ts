import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  repo: {
    findPendingByTokenHash: vi.fn(),
    takePendingRegistration: vi.fn(),
    deletePendingRegistration: vi.fn(),
    replaceExpiredToken: vi.fn(),
    accountExists: vi.fn(),
    hasPendingInvitation: vi.fn(),
    isCapReachedNow: vi.fn(),
  },
  create: vi.fn(),
  noteCap: vi.fn(),
  lockEmail: vi.fn(),
  rateLimit: vi.fn(),
  sendMail: vi.fn(),
  assertRegistrationOpen: vi.fn(),
  isRegistrationOpen: vi.fn(),
  writeAuditLog: vi.fn(),
  withOrganization: vi.fn(),
  hashPassword: vi.fn(),
  invalidateEntitlements: vi.fn(),
}));
vi.mock("./registration.repository", () => m.repo);
vi.mock("./registration.create", async (orig) => ({
  ...(await orig<typeof import("./registration.create")>()),
  createSelfRegisteredAccount: m.create,
  noteRegistrationCapReached: m.noteCap,
}));
vi.mock("@/modules/platform/organization-create.repository", () => ({
  inTransaction: (fn: (tx: unknown) => unknown) => fn({ tx: true }),
  lockEmail: m.lockEmail,
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: m.rateLimit }));
vi.mock("@/lib/auth/password", () => ({ hashPassword: m.hashPassword }));
vi.mock("@/lib/organization-context", () => ({ withOrganization: m.withOrganization }));
vi.mock("@/modules/audit/audit.service", () => ({ writeAuditLog: m.writeAuditLog }));
vi.mock("@/modules/subscriptions/subscription.entitlements", async (orig) => ({
  ...(await orig<typeof import("@/modules/subscriptions/subscription.entitlements")>()),
  invalidateEntitlements: m.invalidateEntitlements,
}));
vi.mock("@/modules/mailer/mailer.service", () => ({ sendMail: m.sendMail }));
vi.mock("./registration.settings", async (orig) => ({
  ...(await orig<typeof import("./registration.settings")>()),
  assertRegistrationOpen: m.assertRegistrationOpen,
  isRegistrationOpen: m.isRegistrationOpen,
}));

import { RegistrationCapReachedError, RegistrationEmailTakenError } from "./registration.create";
import { confirmRegistration, peekRegistration, previewRegistration, resendRegistration } from "./registration.service";
import { RegistrationClosedError } from "./registration.settings";

const HOUR = 3_600_000;
const IP = "198.51.100.7";
const now = new Date("2026-10-15T10:00:00Z");
const row = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  email: "mario@rossi.it",
  name: "Mario",
  organizationName: "Acme",
  invoicingMode: "azienda",
  expiresAt: new Date(now.getTime() + HOUR),
  termsVersion: "t1",
  privacyVersion: "p1",
  acceptedAt: new Date(now.getTime() - HOUR),
  ...over,
});
const jobs: Array<() => Promise<void>> = [];
const defer = (work: () => Promise<void>) => void jobs.push(work);

beforeEach(() => {
  vi.clearAllMocks();
  jobs.length = 0;
  vi.stubEnv("APP_URL", "https://app.example.it");
  m.assertRegistrationOpen.mockResolvedValue(undefined);
  m.isRegistrationOpen.mockResolvedValue(true);
  m.repo.findPendingByTokenHash.mockResolvedValue(row());
  m.repo.takePendingRegistration.mockResolvedValue(true);
  m.repo.replaceExpiredToken.mockResolvedValue(true);
  m.repo.accountExists.mockResolvedValue(false);
  m.repo.hasPendingInvitation.mockResolvedValue(false);
  m.create.mockResolvedValue({ userId: "u1", organizationId: "o1" });
  m.rateLimit.mockResolvedValue({ ok: true, retryAfterMs: 0 });
  m.repo.isCapReachedNow.mockResolvedValue(false);
  m.hashPassword.mockResolvedValue("HASH");
  m.withOrganization.mockImplementation((_id: string, fn: () => unknown) => fn());
  m.sendMail.mockResolvedValue({ status: "sent", messageId: "m" });
});

describe("previewRegistration", () => {
  it("valido: nome, email e azienda e nient'altro", async () => {
    expect(await previewRegistration("tok", now)).toEqual({
      state: "valid",
      name: "Mario",
      email: "mario@rossi.it",
      organizationName: "Acme",
    });
  });

  it("scaduto, sconosciuto o token enorme: solo lo stato, nessun dato", async () => {
    m.repo.findPendingByTokenHash.mockResolvedValue(row({ expiresAt: new Date(now.getTime() - 1) }));
    expect(await previewRegistration("tok", now)).toEqual({ state: "expired" });
    m.repo.findPendingByTokenHash.mockResolvedValue(null);
    expect(await previewRegistration("tok", now)).toEqual({ state: "invalid" });
    expect(await previewRegistration("x".repeat(500), now)).toEqual({ state: "invalid" });
  });

  it("non scrive niente", async () => {
    await previewRegistration("tok", now);
    expect(m.repo.takePendingRegistration).not.toHaveBeenCalled();
    expect(m.repo.replaceExpiredToken).not.toHaveBeenCalled();
    expect(m.repo.deletePendingRegistration).not.toHaveBeenCalled();
  });
});

describe("peekRegistration", () => {
  it("valido, scaduto, sconosciuto, non plausibile; cerca solo per hash", async () => {
    expect(await peekRegistration("tok", now)).toBe("valid");
    const hash = m.repo.findPendingByTokenHash.mock.calls[0]![0] as string;
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("tok");
    m.repo.findPendingByTokenHash.mockResolvedValue(row({ expiresAt: new Date(now.getTime() - 1) }));
    expect(await peekRegistration("tok", now)).toBe("expired");
    m.repo.findPendingByTokenHash.mockResolvedValue(null);
    expect(await peekRegistration("tok", now)).toBe("invalid");
    m.repo.findPendingByTokenHash.mockClear();
    expect(await peekRegistration("x".repeat(500), now)).toBe("invalid");
    expect(await peekRegistration(undefined, now)).toBe("invalid");
    expect(m.repo.findPendingByTokenHash).not.toHaveBeenCalled();
  });
});

describe("confirmRegistration", () => {
  it("chiusa: closed prima di tutto", async () => {
    m.assertRegistrationOpen.mockRejectedValue(new RegistrationClosedError());
    expect(await confirmRegistration({ ip: IP, token: "t", password: "PasswordSicura1", now })).toEqual({ ok: false, reason: "closed" });
    expect(m.repo.findPendingByTokenHash).not.toHaveBeenCalled();
    expect(m.create).not.toHaveBeenCalled();
  });

  it("password debole: weak, senza cercare ne' consumare", async () => {
    expect(await confirmRegistration({ ip: IP, token: "t", password: "corta", now })).toEqual({ ok: false, reason: "weak" });
    expect(m.repo.takePendingRegistration).not.toHaveBeenCalled();
    expect(m.hashPassword).not.toHaveBeenCalled();
  });

  it("token sconosciuto: invalid; scaduto: expired senza creare", async () => {
    m.repo.findPendingByTokenHash.mockResolvedValue(null);
    expect(await confirmRegistration({ ip: IP, token: "t", password: "PasswordSicura1", now })).toEqual({ ok: false, reason: "invalid" });
    m.repo.findPendingByTokenHash.mockResolvedValue(row({ expiresAt: new Date(now.getTime() - 1) }));
    expect(await confirmRegistration({ ip: IP, token: "t", password: "PasswordSicura1", now })).toEqual({ ok: false, reason: "expired" });
    expect(m.create).not.toHaveBeenCalled();
  });

  it("riga gia' presa da un'altra conferma: invalid, niente creazione", async () => {
    m.repo.takePendingRegistration.mockResolvedValue(false);
    expect(await confirmRegistration({ ip: IP, token: "t", password: "PasswordSicura1", now })).toEqual({ ok: false, reason: "invalid" });
    expect(m.create).not.toHaveBeenCalled();
  });

  it("successo: lock dell'email prima della presa, hash della password, registro dell'azienda", async () => {
    const order: string[] = [];
    m.lockEmail.mockImplementation(async () => void order.push("lock"));
    m.repo.takePendingRegistration.mockImplementation(async () => (order.push("take"), true));
    m.create.mockImplementation(async () => (order.push("create"), { userId: "u1", organizationId: "o1" }));
    expect(await confirmRegistration({ ip: IP, token: "t", password: "PasswordSicura1", now })).toEqual({ ok: true, email: "mario@rossi.it" });
    expect(order).toEqual(["lock", "take", "create"]);
    expect(m.create).toHaveBeenCalledWith(
      { tx: true },
      expect.objectContaining({
        email: "mario@rossi.it",
        passwordHash: "HASH",
        organizationName: "Acme",
        legal: expect.objectContaining({ terms: "t1", privacy: "p1", source: "registration" }),
        now,
      }),
    );
    expect(m.writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", action: "user.registered", entityId: "u1" }));
    expect(m.invalidateEntitlements).toHaveBeenCalledWith("o1");
  });

  it("limiti: chiavi per hash del token e per IP, mai il token in chiaro; oltre il limite too_many senza bcrypt", async () => {
    await confirmRegistration({ ip: IP, token: "t", password: "PasswordSicura1", now });
    const calls = m.rateLimit.mock.calls;
    expect(calls[0]![0]).toMatch(/^register:confirm:[0-9a-f]{64}$/);
    expect(calls[0]!.slice(1)).toEqual([5, 15 * 60 * 1000]);
    expect(calls[1]).toEqual([`register:confirm:ip:${IP}`, 20, 15 * 60 * 1000]);
    m.hashPassword.mockClear();
    m.create.mockClear();
    m.rateLimit.mockImplementation(async (key: string) => ({ ok: !key.startsWith("register:confirm:ip:"), retryAfterMs: 0 }));
    expect(await confirmRegistration({ ip: IP, token: "t", password: "PasswordSicura1", now })).toEqual({ ok: false, reason: "too_many" });
    m.rateLimit.mockImplementation(async (key: string) => ({ ok: !/^register:confirm:[0-9a-f]{64}$/.test(key), retryAfterMs: 0 }));
    expect(await confirmRegistration({ ip: IP, token: "t", password: "PasswordSicura1", now })).toEqual({ ok: false, reason: "too_many" });
    expect(m.hashPassword).not.toHaveBeenCalled();
    expect(m.create).not.toHaveBeenCalled();
  });

  it("token sconosciuto o scaduto: nessun contatore consumato", async () => {
    m.repo.findPendingByTokenHash.mockResolvedValue(null);
    await confirmRegistration({ ip: IP, token: "casuale", password: "PasswordSicura1", now });
    m.repo.findPendingByTokenHash.mockResolvedValue(row({ expiresAt: new Date(now.getTime() - 1) }));
    await confirmRegistration({ ip: IP, token: "vecchio", password: "PasswordSicura1", now });
    expect(m.rateLimit).not.toHaveBeenCalled();
  });

  it("tetto gia' raggiunto in lettura: cap senza bcrypt ne' transazione, e il segnale parte", async () => {
    m.repo.isCapReachedNow.mockResolvedValue(true);
    expect(await confirmRegistration({ ip: IP, token: "t", password: "PasswordSicura1", now })).toEqual({ ok: false, reason: "cap" });
    expect(m.repo.isCapReachedNow).toHaveBeenCalledWith(now);
    expect(m.hashPassword).not.toHaveBeenCalled();
    expect(m.lockEmail).not.toHaveBeenCalled();
    expect(m.create).not.toHaveBeenCalled();
    expect(m.noteCap).toHaveBeenCalledWith(now);
    expect(m.repo.deletePendingRegistration).not.toHaveBeenCalled();
  });

  it("tetto: cap, e la riga di attesa non si tocca", async () => {
    m.create.mockRejectedValue(new RegistrationCapReachedError());
    expect(await confirmRegistration({ ip: IP, token: "t", password: "PasswordSicura1", now })).toEqual({ ok: false, reason: "cap" });
    expect(m.repo.deletePendingRegistration).not.toHaveBeenCalled();
    expect(m.writeAuditLog).not.toHaveBeenCalled();
    expect(m.noteCap).toHaveBeenCalledWith(now);
  });

  it("indirizzo gia' preso: email_taken e la riga inutilizzabile si toglie", async () => {
    m.create.mockRejectedValue(new RegistrationEmailTakenError());
    expect(await confirmRegistration({ ip: IP, token: "t", password: "PasswordSicura1", now })).toEqual({ ok: false, reason: "email_taken" });
    expect(m.repo.deletePendingRegistration).toHaveBeenCalledWith("p1", expect.stringMatching(/^[0-9a-f]{64}$/));
  });

  it("errore imprevisto: si rilancia", async () => {
    m.create.mockRejectedValue(new Error("db giu'"));
    await expect(confirmRegistration({ ip: IP, token: "t", password: "PasswordSicura1", now })).rejects.toThrow("db giu'");
  });

  it("registro dell'azienda che fallisce dopo il commit: la registrazione riesce, si logga solo il nome dell'errore", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    m.withOrganization.mockRejectedValue(new TypeError("dettaglio riservato: mario@rossi.it"));
    expect(await confirmRegistration({ ip: IP, token: "t", password: "PasswordSicura1", now })).toEqual({ ok: true, email: "mario@rossi.it" });
    const logged = JSON.stringify(err.mock.calls);
    expect(logged).toContain("TypeError");
    expect(logged).not.toContain("mario@rossi.it");
    err.mockRestore();
  });
});

describe("resendRegistration", () => {
  const expired = () => row({ expiresAt: new Date(now.getTime() - 1) });

  it("link ancora valido, sconosciuto o non plausibile: ok:true, niente limiti ne' lavoro", async () => {
    expect(await resendRegistration("t", defer, now)).toEqual({ ok: true });
    m.repo.findPendingByTokenHash.mockResolvedValue(null);
    expect(await resendRegistration("t", defer, now)).toEqual({ ok: true });
    expect(await resendRegistration(undefined, defer, now)).toEqual({ ok: true });
    expect(m.rateLimit).not.toHaveBeenCalled();
    expect(jobs).toHaveLength(0);
  });

  it("interruttore spento: ok:true prima di consumare i limiti, nessuna ricerca e nessun lavoro", async () => {
    m.repo.findPendingByTokenHash.mockResolvedValue(expired());
    m.isRegistrationOpen.mockResolvedValue(false);
    expect(await resendRegistration("t", defer, now)).toEqual({ ok: true });
    expect(m.isRegistrationOpen).toHaveBeenCalledWith("email");
    expect(m.rateLimit).not.toHaveBeenCalled();
    expect(m.repo.accountExists).not.toHaveBeenCalled();
    expect(jobs).toHaveLength(0);
  });

  it("scaduto: conta i due limiti per email e rimanda il lavoro; token nuovo, mail con il link nuovo", async () => {
    m.repo.findPendingByTokenHash.mockResolvedValue(expired());
    expect(await resendRegistration("vecchio", defer, now)).toEqual({ ok: true });
    expect(m.rateLimit.mock.calls.map((c) => c[0])).toEqual(["register:email:mario@rossi.it", "register:email:day:mario@rossi.it"]);
    expect(m.repo.replaceExpiredToken).not.toHaveBeenCalled();
    await jobs[0]!();
    const [id, oldHash, data] = m.repo.replaceExpiredToken.mock.calls[0]!;
    expect(id).toBe("p1");
    expect(data.tokenHash).not.toBe(oldHash);
    expect(m.sendMail).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(m.repo.replaceExpiredToken.mock.calls)).not.toContain("vecchio");
  });

  it("nel frattempo l'indirizzo ha un account: la stessa email della richiesta, nessun nuovo token", async () => {
    m.repo.findPendingByTokenHash.mockResolvedValue(expired());
    m.repo.accountExists.mockResolvedValue(true);
    expect(await resendRegistration("t", defer, now)).toEqual({ ok: true });
    await jobs[0]!();
    expect(m.repo.replaceExpiredToken).not.toHaveBeenCalled();
    expect(m.sendMail).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(m.sendMail.mock.calls)).not.toContain("registrati/conferma");
  });

  it("nel frattempo l'indirizzo ha un invito vivo: l'email dell'invito, nessun nuovo token", async () => {
    m.repo.findPendingByTokenHash.mockResolvedValue(expired());
    m.repo.hasPendingInvitation.mockResolvedValue(true);
    await resendRegistration("t", defer, now);
    await jobs[0]!();
    expect(m.repo.replaceExpiredToken).not.toHaveBeenCalled();
    expect(m.sendMail).toHaveBeenCalledTimes(1);
  });

  it("oltre un limite: ok:true, nessun lavoro", async () => {
    m.repo.findPendingByTokenHash.mockResolvedValue(expired());
    m.rateLimit.mockResolvedValueOnce({ ok: false, retryAfterMs: 1 }).mockResolvedValue({ ok: true, retryAfterMs: 0 });
    expect(await resendRegistration("t", defer, now)).toEqual({ ok: true });
    expect(m.rateLimit).toHaveBeenCalledTimes(2);
    expect(jobs).toHaveLength(0);
  });

  it("registrazioni chiuse nel frattempo: il lavoro non scrive ne' invia", async () => {
    m.repo.findPendingByTokenHash.mockResolvedValue(expired());
    // Aperta alla richiesta, chiusa quando il lavoro differito parte.
    m.isRegistrationOpen.mockResolvedValueOnce(true).mockResolvedValue(false);
    await resendRegistration("t", defer, now);
    expect(jobs).toHaveLength(1);
    await jobs[0]!();
    expect(m.repo.replaceExpiredToken).not.toHaveBeenCalled();
    expect(m.sendMail).not.toHaveBeenCalled();
  });

  it("un errore del lavoro non esce e non mette il token nel log", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    m.repo.findPendingByTokenHash.mockResolvedValue(expired());
    m.repo.replaceExpiredToken.mockRejectedValue(new Error("boom"));
    await resendRegistration("segretissimo", defer, now);
    await expect(jobs[0]!()).resolves.toBeUndefined();
    expect(JSON.stringify(err.mock.calls)).not.toContain("segretissimo");
    err.mockRestore();
  });
});
