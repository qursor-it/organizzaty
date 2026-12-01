import { beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { hashToken } from "@/lib/auth/token-hash";
import {
  ConflictError,
  NotFoundError,
  OrganizationLockedError,
  PermissionDeniedError,
  RateLimitedError,
  UserLimitError,
} from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

const m = vi.hoisted(() => ({
  repo: {
    findById: vi.fn(),
    list: vi.fn(),
    revokePendingForEmail: vi.fn(),
    create: vi.fn(),
    replaceToken: vi.fn(),
    markRevoked: vi.fn(),
    recordEmailOutcome: vi.fn(),
    namesByUserId: vi.fn(),
    organizationName: vi.fn(),
    isOpenSignupTrial: vi.fn(),
  },
  rateLimit: vi.fn(),
  noteEmailProbe: vi.fn(),
  sendMail: vi.fn(),
  isMailConfigured: vi.fn(),
  isEmailRegistered: vi.fn(),
  assertUserSeatAvailable: vi.fn(),
  recordAudit: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock("./invitation.repository", () => m.repo);
vi.mock("@/modules/users/user.platform", () => ({
  noteEmailProbe: m.noteEmailProbe,
  EMAIL_PROBE_VAGUE_MESSAGE: "Non è possibile usare questo indirizzo",
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: m.rateLimit }));
vi.mock("@/modules/mailer/mailer.service", () => ({ sendMail: m.sendMail, isMailConfigured: m.isMailConfigured }));
vi.mock("@/lib/platform/email-registered", () => ({ isEmailRegistered: m.isEmailRegistered }));
vi.mock("@/modules/subscriptions/subscription.users", () => ({ assertUserSeatAvailable: m.assertUserSeatAvailable }));
vi.mock("@/modules/audit/audit.service", () => ({
  recordAudit: m.recordAudit,
  auditActor: (a: { id: string }) => ({ userId: a.id, channel: null }),
}));
vi.mock("@/lib/db", () => ({ transaction: m.transaction }));
vi.mock("@/lib/organization-context", () => ({ currentOrganizationId: async () => "org-1" }));

import {
  createInvitation,
  EmailAlreadyRegisteredError,
  INVITATION_TTL_MS,
  listInvitations,
  resendInvitation,
  revokeInvitation,
} from "./invitation.service";

const owner: AuthUser = { id: "owner-1", role: Role.owner, isActive: true };
const admin: AuthUser = { id: "admin-1", role: Role.admin, isActive: true };
const member: AuthUser = { id: "member-1", role: Role.member, isActive: true };
const input = { name: "Mario", email: "  Mario@Rossi.IT ", role: "member" };

function row(over: Record<string, unknown> = {}) {
  return {
    id: "inv-1",
    email: "mario@rossi.it",
    name: "Mario",
    role: Role.member,
    moduleAccess: [],
    status: "pending",
    expiresAt: new Date(Date.now() + 86_400_000),
    invitedById: "owner-1",
    emailSentAt: null,
    emailError: null,
    ...over,
  };
}

/** Il token che `deliver` ha messo nel link dell'email. */
function tokenInMail(): string {
  const call = m.sendMail.mock.calls[0]![0] as { text: string; html: string };
  return /invito\/([\w-]{43})/.exec(call.text)![1]!;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("APP_URL", "https://app.example.it");
  m.rateLimit.mockResolvedValue({ ok: true, retryAfterMs: 0 });
  m.repo.isOpenSignupTrial.mockResolvedValue(false);
  m.isEmailRegistered.mockResolvedValue(false);
  m.noteEmailProbe.mockResolvedValue({ detail: true });
  m.assertUserSeatAvailable.mockResolvedValue(undefined);
  m.isMailConfigured.mockReturnValue(true);
  m.sendMail.mockResolvedValue({ status: "sent", messageId: "id" });
  m.transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn({ tx: true }));
  m.repo.create.mockImplementation(async (data: Record<string, unknown>) => row({ ...data, id: "inv-1" }));
  m.repo.findById.mockResolvedValue(row());
  m.repo.replaceToken.mockResolvedValue(true);
  m.repo.markRevoked.mockResolvedValue(true);
  m.repo.namesByUserId.mockResolvedValue(new Map([["owner-1", "Anna Bianchi"]]));
  m.repo.organizationName.mockResolvedValue("Studio Rossi");
  m.repo.recordEmailOutcome.mockResolvedValue(undefined);
});

describe("createInvitation: permessi", () => {
  it("un member non invita", async () => {
    await expect(createInvitation(member, input)).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(m.repo.create).not.toHaveBeenCalled();
  });

  it("un admin non invita come owner ne' come admin", async () => {
    await expect(createInvitation(admin, { ...input, role: "owner" })).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(createInvitation(admin, { ...input, role: "admin" })).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(m.repo.create).not.toHaveBeenCalled();
  });

  it("un admin non da' permessi per modulo, nemmeno uno che ha", async () => {
    const grants = [{ module: "quotes", level: "read" }];
    await expect(createInvitation(admin, { ...input, moduleAccess: grants })).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(m.repo.create).not.toHaveBeenCalled();
  });

  it("un admin invita un member senza permessi per modulo", async () => {
    const { invitation } = await createInvitation(admin, input);
    expect(invitation.role).toBe(Role.member);
  });

  it("il livello gestione sul modulo utenti non si da' mai, nemmeno l'owner", async () => {
    await expect(
      createInvitation(owner, { ...input, moduleAccess: [{ module: "users", level: "manage" }] }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("l'owner da' ruolo e permessi per modulo, salvati nell'invito", async () => {
    await createInvitation(owner, { ...input, role: "admin", moduleAccess: [{ module: "quotes", level: "write" }] });
    expect(m.repo.create.mock.calls[0]![0]).toMatchObject({
      role: Role.admin,
      moduleAccess: [{ module: "quotes", level: "write" }],
    });
  });

  it("input non valido: un solo livello per modulo, modulo sconosciuto, email sbagliata", async () => {
    const dup = [
      { module: "quotes", level: "read" },
      { module: "quotes", level: "write" },
    ];
    await expect(createInvitation(owner, { ...input, moduleAccess: dup })).rejects.toThrow();
    await expect(createInvitation(owner, { ...input, moduleAccess: [{ module: "boh", level: "read" }] })).rejects.toThrow();
    await expect(createInvitation(owner, { ...input, email: "non-una-email" })).rejects.toThrow();
    await expect(createInvitation(owner, { ...input, name: "   " })).rejects.toThrow();
  });
});

describe("createInvitation: regole nell'ordine", () => {
  it("normalizza l'email, scade tra 7 giorni, salva solo l'hash", async () => {
    const before = Date.now();
    const { invitation } = await createInvitation(owner, input);
    const data = m.repo.create.mock.calls[0]![0] as { email: string; tokenHash: string; expiresAt: Date };
    expect(invitation.email).toBe("mario@rossi.it");
    expect(data.email).toBe("mario@rossi.it");
    expect(data.expiresAt.getTime() - before).toBeGreaterThanOrEqual(INVITATION_TTL_MS - 1000);
    expect(data.expiresAt.getTime() - before).toBeLessThanOrEqual(INVITATION_TTL_MS + 5000);
    const token = tokenInMail();
    expect(data.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(m.repo.create.mock.calls)).not.toContain(token);
  });

  it("revoca l'invito pending della stessa email nella stessa transazione della creazione", async () => {
    await createInvitation(owner, input);
    expect(m.repo.revokePendingForEmail).toHaveBeenCalledWith("mario@rossi.it", { tx: true });
    expect(m.repo.create.mock.calls[0]![1]).toEqual({ tx: true });
    expect(m.repo.revokePendingForEmail.mock.invocationCallOrder[0]).toBeLessThan(m.repo.create.mock.invocationCallOrder[0]!);
  });

  it("limiti: attore 20/ora, azienda 100/giorno, destinatario 3/giorno", async () => {
    await createInvitation(owner, input);
    expect(m.rateLimit.mock.calls).toEqual([
      ["invite:actor:owner-1", 20, 3_600_000],
      ["invite:org:org-1", 100, 86_400_000],
      ["invite:target:org-1:mario@rossi.it", 3, 86_400_000],
    ]);
  });

  it("prova nata da registrazione: 10 inviti al giorno per l'azienda, stessa chiave", async () => {
    m.repo.isOpenSignupTrial.mockResolvedValue(true);
    await createInvitation(owner, input);
    expect(m.repo.isOpenSignupTrial).toHaveBeenCalledWith("org-1");
    expect(m.rateLimit.mock.calls[1]).toEqual(["invite:org:org-1", 10, 86_400_000]);
  });

  it("il limite stretto vale anche per il rinvio", async () => {
    m.repo.isOpenSignupTrial.mockResolvedValue(true);
    await resendInvitation(owner, "inv-1");
    expect(m.rateLimit.mock.calls[1]).toEqual(["invite:org:org-1", 10, 86_400_000]);
  });

  it.each(["Mario\nRossi", "Mario\u0007Rossi", "http://truffa.example", "www.truffa.example"])(
    "nome dell'invitato non ammesso: %j",
    async (name) => {
      await expect(createInvitation(owner, { ...input, name })).rejects.toThrow();
      expect(m.repo.create).not.toHaveBeenCalled();
    },
  );

  it("limite superato: 429 e nessun invito", async () => {
    m.rateLimit.mockResolvedValueOnce({ ok: true, retryAfterMs: 0 }).mockResolvedValueOnce({ ok: false, retryAfterMs: 5000 });
    const error = await createInvitation(owner, input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitedError);
    expect((error as RateLimitedError).httpStatus).toBe(429);
    expect(m.isEmailRegistered).not.toHaveBeenCalled();
    expect(m.repo.create).not.toHaveBeenCalled();
  });

  it("il limite viene prima del controllo dell'email: chi insiste non scopre quali indirizzi hanno un account", async () => {
    m.rateLimit.mockResolvedValue({ ok: false, retryAfterMs: 1000 });
    m.isEmailRegistered.mockResolvedValue(true);
    await expect(createInvitation(owner, input)).rejects.toBeInstanceOf(RateLimitedError);
  });

  it("email con un account: errore chiaro, nessun invito, nessun posto controllato", async () => {
    m.isEmailRegistered.mockResolvedValue(true);
    const error = await createInvitation(owner, input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailAlreadyRegisteredError);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as Error).message).toContain("ha già un account su Organizzaty");
    expect(m.isEmailRegistered).toHaveBeenCalledWith("mario@rossi.it");
    expect(m.assertUserSeatAvailable).not.toHaveBeenCalled();
    expect(m.repo.create).not.toHaveBeenCalled();
  });

  it("email con un account: conta il sondaggio per l'azienda; oltre il tetto la risposta e' vaga", async () => {
    m.isEmailRegistered.mockResolvedValue(true);
    await createInvitation(owner, input).catch(() => undefined);
    expect(m.noteEmailProbe).toHaveBeenCalledWith("org-1", "owner-1");
    m.noteEmailProbe.mockResolvedValue({ detail: false });
    const error = await createInvitation(owner, input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).not.toBeInstanceOf(EmailAlreadyRegisteredError);
    expect((error as Error).message).toBe("Non è possibile usare questo indirizzo");
    expect(m.repo.create).not.toHaveBeenCalled();
  });

  it("email senza account: nessun sondaggio contato", async () => {
    await createInvitation(owner, input);
    expect(m.noteEmailProbe).not.toHaveBeenCalled();
  });

  it("posti pieni: UserLimitError, nessun invito", async () => {
    m.assertUserSeatAvailable.mockRejectedValue(new UserLimitError(3));
    await expect(createInvitation(owner, input)).rejects.toBeInstanceOf(UserLimitError);
    expect(m.assertUserSeatAvailable).toHaveBeenCalledWith("org-1");
    expect(m.repo.create).not.toHaveBeenCalled();
  });

  it("azienda bloccata: la transazione rifiuta, nessun invito e nessuna email", async () => {
    m.transaction.mockRejectedValue(new OrganizationLockedError("locked", null));
    await expect(createInvitation(owner, input)).rejects.toBeInstanceOf(OrganizationLockedError);
    expect(m.sendMail).not.toHaveBeenCalled();
  });

  it("senza APP_URL: messaggio chiaro, nessun limite consumato, nessun invito", async () => {
    vi.stubEnv("APP_URL", "");
    const error = await createInvitation(owner, input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as Error).message).toContain("APP_URL");
    expect(m.rateLimit).not.toHaveBeenCalled();
    expect(m.repo.create).not.toHaveBeenCalled();
  });
});

describe("createInvitation: l'email", () => {
  it("l'email porta il nome di chi invita e dell'azienda, il link con il token", async () => {
    await createInvitation(owner, input);
    const mail = m.sendMail.mock.calls[0]![0] as { kind: string; to: string; subject: string; text: string };
    expect(mail.kind).toBe("invitation");
    expect(mail.to).toBe("mario@rossi.it");
    expect(mail.subject).toContain("Anna Bianchi");
    expect(mail.text).toContain("Studio Rossi");
    expect(mail.text).toContain("https://app.example.it/invito/");
  });

  it("consegnata: emailSentAt valorizzato, nessun errore", async () => {
    const { invitation } = await createInvitation(owner, input);
    expect(invitation.emailSentAt).toBeInstanceOf(Date);
    expect(invitation.emailError).toBeNull();
    expect(m.repo.recordEmailOutcome).toHaveBeenCalledWith("inv-1", { emailSentAt: expect.any(Date), emailError: null });
  });

  it("l'SMTP che fallisce non fa fallire l'invito: emailError valorizzato, status pending", async () => {
    m.sendMail.mockResolvedValue({ status: "failed", reason: "ETIMEDOUT" });
    const { invitation, link } = await createInvitation(owner, input);
    expect(invitation.status).toBe("pending");
    expect(invitation.emailSentAt).toBeNull();
    expect(invitation.emailError).toBe("ETIMEDOUT");
    expect(link).toBeNull(); // l'SMTP e' configurato: il link non si mostra
  });

  it("un errore imprevisto nell'invio non fa fallire l'invito e non lascia traccia del token", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.sendMail.mockRejectedValue(new Error("boom con https://app.example.it/invito/segreto"));
    const { invitation } = await createInvitation(owner, input);
    expect(invitation.status).toBe("pending");
    expect(invitation.emailError).toBe("errore sconosciuto");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("segreto");
  });

  it("l'esito non annotato (database) non fa fallire l'invito", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.repo.recordEmailOutcome.mockRejectedValue(new Error("db"));
    await expect(createInvitation(owner, input)).resolves.toMatchObject({ invitation: { status: "pending" } });
  });

  it("senza SMTP configurato il link torna una volta; con SMTP configurato no", async () => {
    m.isMailConfigured.mockReturnValue(false);
    m.sendMail.mockResolvedValue({ status: "logged" });
    const without = await createInvitation(owner, input);
    expect(without.link).toMatch(/^https:\/\/app\.example\.it\/invito\/[\w-]{43}$/);
    expect(without.invitation.emailError).toBe("Invio email non configurato");
    expect(m.repo.create.mock.calls[0]![0]).toMatchObject({ tokenHash: hashToken(without.link!.split("/").pop()!) });

    m.isMailConfigured.mockReturnValue(true);
    m.sendMail.mockResolvedValue({ status: "sent", messageId: "x" });
    expect((await createInvitation(owner, input)).link).toBeNull();
  });
});

describe("audit", () => {
  it("invitation.sent porta email e ruolo, mai il token ne' l'hash", async () => {
    m.isMailConfigured.mockReturnValue(false);
    const { link } = await createInvitation(owner, input);
    const token = link!.split("/").pop()!;
    expect(m.recordAudit).toHaveBeenCalledTimes(1);
    const [entry, client] = m.recordAudit.mock.calls[0]!;
    expect(entry).toMatchObject({
      userId: "owner-1",
      action: "invitation.sent",
      entityType: "Invitation",
      entityId: "inv-1",
      after: { email: "mario@rossi.it", role: Role.member },
    });
    expect(client).toEqual({ tx: true }); // nella stessa transazione
    const serialized = JSON.stringify(entry);
    expect(serialized).not.toContain(token);
    expect(serialized).not.toContain(hashToken(token));
  });
});

describe("resendInvitation", () => {
  it("nuovo token e nuova scadenza, audit invitation.resent senza token", async () => {
    m.isMailConfigured.mockReturnValue(false);
    m.sendMail.mockResolvedValue({ status: "logged" });
    const { invitation, link } = await resendInvitation(owner, "inv-1");
    const token = link!.split("/").pop()!;
    const [id, data] = m.repo.replaceToken.mock.calls[0]! as [string, { tokenHash: string; expiresAt: Date; invitedById: string }, unknown];
    expect(id).toBe("inv-1");
    expect(data.tokenHash).toBe(hashToken(token));
    expect(data.expiresAt.getTime()).toBeGreaterThan(Date.now() + INVITATION_TTL_MS - 5000);
    expect(data.invitedById).toBe(owner.id);
    expect(invitation.expiresAt).toEqual(data.expiresAt);
    const [entry] = m.recordAudit.mock.calls[0]!;
    expect(entry).toMatchObject({ action: "invitation.resent", entityId: "inv-1" });
    expect(JSON.stringify(entry)).not.toContain(token);
  });

  it("stessi limiti e stessi controlli della creazione", async () => {
    await resendInvitation(owner, "inv-1");
    expect(m.rateLimit.mock.calls.map((c) => c[0])).toEqual([
      "invite:actor:owner-1",
      "invite:org:org-1",
      "invite:target:org-1:mario@rossi.it",
    ]);
    m.isEmailRegistered.mockResolvedValue(true);
    await expect(resendInvitation(owner, "inv-1")).rejects.toBeInstanceOf(EmailAlreadyRegisteredError);
    m.isEmailRegistered.mockResolvedValue(false);
    m.assertUserSeatAvailable.mockRejectedValue(new UserLimitError(2));
    await expect(resendInvitation(owner, "inv-1")).rejects.toBeInstanceOf(UserLimitError);
    m.assertUserSeatAvailable.mockResolvedValue(undefined);
    m.rateLimit.mockResolvedValue({ ok: false, retryAfterMs: 1 });
    await expect(resendInvitation(owner, "inv-1")).rejects.toBeInstanceOf(RateLimitedError);
  });

  it("un invito scaduto ma ancora pending si puo' rinviare", async () => {
    m.repo.findById.mockResolvedValue(row({ expiresAt: new Date(Date.now() - 1000) }));
    await expect(resendInvitation(owner, "inv-1")).resolves.toMatchObject({ invitation: { status: "pending" } });
  });

  it("accettato o revocato: ConflictError; sconosciuto: NotFoundError", async () => {
    m.repo.findById.mockResolvedValue(row({ status: "accepted" }));
    await expect(resendInvitation(owner, "inv-1")).rejects.toBeInstanceOf(ConflictError);
    m.repo.findById.mockResolvedValue(row({ status: "revoked" }));
    await expect(resendInvitation(owner, "inv-1")).rejects.toBeInstanceOf(ConflictError);
    m.repo.findById.mockResolvedValue(null);
    await expect(resendInvitation(owner, "inv-1")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("un admin non rinvia un invito da owner (il link lo renderebbe owner) ne' uno con permessi per modulo", async () => {
    m.repo.findById.mockResolvedValue(row({ role: Role.owner }));
    await expect(resendInvitation(admin, "inv-1")).rejects.toBeInstanceOf(PermissionDeniedError);
    m.repo.findById.mockResolvedValue(row({ moduleAccess: [{ module: "quotes", level: "read" }] }));
    await expect(resendInvitation(admin, "inv-1")).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(m.repo.replaceToken).not.toHaveBeenCalled();
  });

  it("l'invito che nel frattempo non e' piu' pending: ConflictError", async () => {
    m.repo.replaceToken.mockResolvedValue(false);
    await expect(resendInvitation(owner, "inv-1")).rejects.toBeInstanceOf(ConflictError);
    expect(m.sendMail).not.toHaveBeenCalled();
  });

  it("l'SMTP che fallisce non fa fallire il rinvio", async () => {
    m.sendMail.mockResolvedValue({ status: "failed", reason: "ECONNREFUSED" });
    const { invitation } = await resendInvitation(owner, "inv-1");
    expect(invitation.emailError).toBe("ECONNREFUSED");
  });
});

describe("revokeInvitation", () => {
  it("pending -> revoked con audit invitation.revoked", async () => {
    await revokeInvitation(owner, "inv-1");
    expect(m.repo.markRevoked).toHaveBeenCalledWith("inv-1", { tx: true });
    expect(m.recordAudit.mock.calls[0]![0]).toMatchObject({
      action: "invitation.revoked",
      entityId: "inv-1",
      before: { email: "mario@rossi.it", status: "pending" },
      after: { status: "revoked" },
    });
  });

  it("un invito gia' accettato: ConflictError", async () => {
    m.repo.findById.mockResolvedValue(row({ status: "accepted" }));
    await expect(revokeInvitation(owner, "inv-1")).rejects.toBeInstanceOf(ConflictError);
    expect(m.repo.markRevoked).not.toHaveBeenCalled();
  });

  it("un invito gia' revocato: ConflictError; sconosciuto: NotFoundError; member: PermissionDeniedError", async () => {
    m.repo.findById.mockResolvedValue(row({ status: "revoked" }));
    await expect(revokeInvitation(owner, "inv-1")).rejects.toBeInstanceOf(ConflictError);
    m.repo.findById.mockResolvedValue(null);
    await expect(revokeInvitation(owner, "inv-1")).rejects.toBeInstanceOf(NotFoundError);
    await expect(revokeInvitation(member, "inv-1")).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("accettato nel frattempo (la presa condizionata non tocca nulla): ConflictError e nessun audit", async () => {
    m.repo.markRevoked.mockResolvedValue(false);
    await expect(revokeInvitation(owner, "inv-1")).rejects.toBeInstanceOf(ConflictError);
    expect(m.recordAudit).not.toHaveBeenCalled();
  });
});

describe("listInvitations", () => {
  it("calcola lo stato scaduto, mette il nome di chi ha invitato e non porta mai il link", async () => {
    m.repo.list.mockResolvedValue([
      row({ id: "a" }),
      row({ id: "b", expiresAt: new Date(Date.now() - 1000) }),
      row({ id: "c", status: "revoked" }),
      row({ id: "d", status: "accepted" }),
    ]);
    const list = await listInvitations(owner);
    expect(list.map((i) => i.status)).toEqual(["pending", "expired", "revoked", "accepted"]);
    expect(list[0]!.invitedByName).toBe("Anna Bianchi");
    for (const item of list) {
      expect(Object.keys(item)).not.toContain("link");
      expect(Object.keys(item)).not.toContain("tokenHash");
    }
  });

  it("un member non vede gli inviti", async () => {
    await expect(listInvitations(member)).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});
