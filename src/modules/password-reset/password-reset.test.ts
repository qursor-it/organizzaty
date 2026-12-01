import { beforeEach, describe, expect, it, vi } from "vitest";

const { repo, rateLimit, sendMail, sendSecurityNotice, writeAuditLog } = vi.hoisted(() => ({
  repo: {
    findCandidateByEmail: vi.fn(),
    replaceTokens: vi.fn(),
    isTokenUsable: vi.fn(),
    consumeTokenAndSetPassword: vi.fn(),
    organizationOfUserForAudit: vi.fn(),
  },
  rateLimit: vi.fn(),
  sendMail: vi.fn(),
  sendSecurityNotice: vi.fn(),
  writeAuditLog: vi.fn(),
}));
vi.mock("./password-reset.repository", () => repo);
vi.mock("@/lib/rate-limit", () => ({ rateLimit }));
vi.mock("@/modules/mailer/mailer.service", () => ({ sendMail }));
vi.mock("@/modules/mailer/security-notice", () => ({ sendSecurityNotice }));
vi.mock("@/modules/audit/audit.service", () => ({ writeAuditLog }));

import { completePasswordReset, peekPasswordReset, requestPasswordReset } from "./password-reset.service";

const user = { id: "u1", name: "Mario", email: "mario@rossi.it", isActive: true, deletedAt: null, isServiceAccount: false };
const jobs: Array<() => Promise<void>> = [];
const defer = (work: () => Promise<void>) => void jobs.push(work);
const flush = async () => {
  for (const j of jobs.splice(0)) await j();
};

beforeEach(() => {
  vi.clearAllMocks();
  jobs.length = 0;
  vi.stubEnv("APP_URL", "https://app.example.it");
  rateLimit.mockResolvedValue({ ok: true, retryAfterMs: 0 });
  repo.findCandidateByEmail.mockResolvedValue(user);
  sendMail.mockResolvedValue({ status: "sent", messageId: "m" });
});

describe("requestPasswordReset", () => {
  it("risponde ok e non fa nulla nella risposta: token e invio sono differiti", async () => {
    expect(await requestPasswordReset({ email: " Mario@Rossi.it ", ip: "1.1.1.1" }, defer)).toEqual({ ok: true });
    expect(repo.findCandidateByEmail).toHaveBeenCalledWith("mario@rossi.it");
    expect(repo.replaceTokens).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
    await flush();
    expect(repo.replaceTokens).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it("nel database va l'hash, nell'email il token del link; scade tra un'ora", async () => {
    await requestPasswordReset({ email: "mario@rossi.it", ip: "1.1.1.1" }, defer);
    await flush();
    const arg = repo.replaceTokens.mock.calls[0]![0];
    const mail = sendMail.mock.calls[0]![0];
    const token = /reimposta-password\/([\w-]{43})/.exec(mail.text)![1]!;
    expect(arg.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(arg.tokenHash).not.toContain(token);
    expect(arg.expiresAt.getTime() - arg.now.getTime()).toBe(60 * 60 * 1000);
    expect(mail.kind).toBe("password_reset");
    expect(mail.to).toBe("mario@rossi.it");
  });

  it.each([
    ["inesistente", null],
    ["disattivata", { ...user, isActive: false }],
    ["cancellata", { ...user, deletedAt: new Date() }],
    ["account macchina", { ...user, isServiceAccount: true }],
  ])("email %s: stessa risposta, nessun lavoro differito", async (_n, found) => {
    repo.findCandidateByEmail.mockResolvedValue(found);
    expect(await requestPasswordReset({ email: "x@y.it", ip: "1.1.1.1" }, defer)).toEqual({ ok: true });
    expect(jobs).toHaveLength(0);
  });

  it("input che non e' un'email: stessa risposta, nessuna ricerca", async () => {
    expect(await requestPasswordReset({ email: 42, ip: "1.1.1.1" }, defer)).toEqual({ ok: true });
    expect(repo.findCandidateByEmail).not.toHaveBeenCalled();
  });

  it("limite superato (IP o email): stessa risposta, nessuna email", async () => {
    rateLimit.mockImplementation(async (key: string) => ({ ok: !key.startsWith("pwreset:email:"), retryAfterMs: 1 }));
    expect(await requestPasswordReset({ email: "mario@rossi.it", ip: "1.1.1.1" }, defer)).toEqual({ ok: true });
    expect(jobs).toHaveLength(0);
    rateLimit.mockImplementation(async (key: string) => ({ ok: !key.startsWith("pwreset:ip:"), retryAfterMs: 1 }));
    expect(await requestPasswordReset({ email: "mario@rossi.it", ip: "1.1.1.1" }, defer)).toEqual({ ok: true });
    expect(jobs).toHaveLength(0);
  });

  it("i limiti sono 10 ogni 15 minuti per IP e 3 ogni ora per email", async () => {
    await requestPasswordReset({ email: "mario@rossi.it", ip: "9.9.9.9" }, defer);
    expect(rateLimit).toHaveBeenCalledWith("pwreset:ip:9.9.9.9", 10, 15 * 60_000);
    expect(rateLimit).toHaveBeenCalledWith("pwreset:email:mario@rossi.it", 3, 60 * 60_000);
  });

  it("senza APP_URL non crea il token ne' manda email con un link rotto", async () => {
    vi.stubEnv("APP_URL", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await requestPasswordReset({ email: "mario@rossi.it", ip: "1.1.1.1" }, defer);
    await flush();
    expect(repo.replaceTokens).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it("un errore del lavoro differito non esce e non mette l'indirizzo nel log", async () => {
    repo.replaceTokens.mockRejectedValue(new Error("boom mario@rossi.it"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await requestPasswordReset({ email: "mario@rossi.it", ip: "1.1.1.1" }, defer);
    await expect(flush()).resolves.toBeUndefined();
    expect(JSON.stringify(err.mock.calls)).not.toContain("mario@rossi.it");
  });
});

describe("peekPasswordReset e completePasswordReset", () => {
  it("peek: token vuoto e' invalid senza toccare il database", async () => {
    expect(await peekPasswordReset("")).toBe("invalid");
    expect(repo.isTokenUsable).not.toHaveBeenCalled();
  });

  it("password troppo corta: weak, il token non si consuma", async () => {
    expect(await completePasswordReset({ token: "abc", password: "corta" })).toEqual({ ok: false, reason: "weak" });
    expect(repo.consumeTokenAndSetPassword).not.toHaveBeenCalled();
  });

  it("token non utilizzabile: invalid", async () => {
    repo.isTokenUsable.mockResolvedValue(false);
    expect(await completePasswordReset({ token: "abc", password: "NuovaPassword1" })).toEqual({ ok: false, reason: "invalid" });
    expect(repo.consumeTokenAndSetPassword).not.toHaveBeenCalled();
  });

  it("perso la presa (un'altra richiesta e' arrivata prima): invalid e nessun audit", async () => {
    repo.isTokenUsable.mockResolvedValue(true);
    repo.consumeTokenAndSetPassword.mockResolvedValue(null);
    expect(await completePasswordReset({ token: "abc", password: "NuovaPassword1" })).toEqual({ ok: false, reason: "invalid" });
    expect(writeAuditLog).not.toHaveBeenCalled();
    expect(sendSecurityNotice).not.toHaveBeenCalled();
  });

  it("riuscito: audit senza token ne' hash; senza membership nessun audit", async () => {
    repo.isTokenUsable.mockResolvedValue(true);
    repo.consumeTokenAndSetPassword.mockResolvedValue("u1");
    repo.organizationOfUserForAudit.mockResolvedValue("org1");
    expect(await completePasswordReset({ token: "abc", password: "NuovaPassword1" })).toEqual({ ok: true });
    const audit = writeAuditLog.mock.calls[0]![0];
    expect(audit).toMatchObject({ action: "user.password_reset", entityType: "User", entityId: "u1", userId: "u1" });
    expect(JSON.stringify(audit)).not.toMatch(/abc|NuovaPassword1|argon|bcrypt/);
    expect(sendSecurityNotice).toHaveBeenCalledWith("u1", "password_changed");

    writeAuditLog.mockClear();
    repo.organizationOfUserForAudit.mockResolvedValue(null);
    await completePasswordReset({ token: "abc", password: "NuovaPassword1" });
    expect(writeAuditLog).not.toHaveBeenCalled();
  });
});
