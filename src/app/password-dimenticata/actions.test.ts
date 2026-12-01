import { beforeEach, describe, expect, it, vi } from "vitest";

const { repo, rateLimit, sendMail, afterJobs } = vi.hoisted(() => ({
  repo: { findCandidateByEmail: vi.fn(), replaceTokens: vi.fn() },
  rateLimit: vi.fn(),
  sendMail: vi.fn(),
  afterJobs: [] as Array<() => Promise<void>>,
}));
vi.mock("@/modules/password-reset/password-reset.repository", () => repo);
vi.mock("@/lib/rate-limit", () => ({ rateLimit }));
vi.mock("@/modules/mailer/mailer.service", () => ({ sendMail }));
vi.mock("@/modules/audit/audit.service", () => ({ writeAuditLog: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "9.9.9.9" }) }));
vi.mock("next/server", () => ({ after: (work: () => Promise<void>) => void afterJobs.push(work) }));

import { requestPasswordResetAction } from "./actions";

const user = { id: "u1", name: "Mario", email: "mario@rossi.it", isActive: true, deletedAt: null, isServiceAccount: false };

function form(email: string) {
  const f = new FormData();
  f.set("email", email);
  return f;
}

beforeEach(() => {
  vi.clearAllMocks();
  afterJobs.length = 0;
  vi.stubEnv("APP_URL", "https://app.example.it");
  rateLimit.mockResolvedValue({ ok: true, retryAfterMs: 0 });
  sendMail.mockResolvedValue({ status: "sent", messageId: "m" });
});

describe("requestPasswordResetAction", () => {
  it("risponde allo stesso modo per un'email esistente e per una inesistente", async () => {
    repo.findCandidateByEmail.mockResolvedValueOnce(user).mockResolvedValueOnce(null);
    const esistente = await requestPasswordResetAction({}, form("mario@rossi.it"));
    const inesistente = await requestPasswordResetAction({}, form("nessuno@rossi.it"));
    expect(esistente).toEqual({ sent: true });
    expect(inesistente).toEqual(esistente);
  });

  it("l'invio passa da after(): non e' ancora partito quando l'azione risponde", async () => {
    repo.findCandidateByEmail.mockResolvedValue(user);
    await requestPasswordResetAction({}, form("mario@rossi.it"));
    expect(afterJobs).toHaveLength(1);
    expect(repo.replaceTokens).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
    await afterJobs[0]!();
    expect(repo.replaceTokens).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it("per un'email inesistente non c'e' nessun lavoro differito", async () => {
    repo.findCandidateByEmail.mockResolvedValue(null);
    await requestPasswordResetAction({}, form("nessuno@rossi.it"));
    expect(afterJobs).toHaveLength(0);
  });

  it("l'IP viene dall'intestazione x-forwarded-for", async () => {
    repo.findCandidateByEmail.mockResolvedValue(null);
    await requestPasswordResetAction({}, form("a@b.it"));
    expect(rateLimit).toHaveBeenCalledWith("pwreset:ip:9.9.9.9", expect.any(Number), expect.any(Number));
  });
});
