import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashToken } from "@/lib/auth/token-hash";
import { UserLimitError } from "@/lib/errors";

const m = vi.hoisted(() => ({
  repo: { findByTokenHash: vi.fn(), acceptInvitation: vi.fn(), findInviterMember: vi.fn(), isActivePlatformAdmin: vi.fn() },
  getEntitlements: vi.fn(),
  invalidateEntitlements: vi.fn(),
  assertUserSeatAvailable: vi.fn(),
  isEmailRegistered: vi.fn(),
  writeAuditLog: vi.fn(),
  withOrganization: vi.fn(),
}));
vi.mock("./invitation.accept.repository", () => m.repo);
vi.mock("@/modules/subscriptions/subscription.entitlements", () => ({
  getEntitlements: m.getEntitlements,
  invalidateEntitlements: m.invalidateEntitlements,
}));
vi.mock("@/modules/subscriptions/subscription.users", () => ({ assertUserSeatAvailable: m.assertUserSeatAvailable }));
vi.mock("@/lib/platform/email-registered", () => ({ isEmailRegistered: m.isEmailRegistered }));
vi.mock("@/modules/audit/audit.service", () => ({ writeAuditLog: m.writeAuditLog }));
vi.mock("@/lib/organization-context", () => ({ withOrganization: m.withOrganization }));
vi.mock("@/lib/auth/password", () => ({ hashPassword: async (p: string) => `hash:${p}` }));

import { acceptInvitationWithPassword, chosenName, peekInvitation } from "./invitation.accept";

const TOKEN = "t".repeat(43);
const future = () => new Date(Date.now() + 86_400_000);

function invitation(over: Record<string, unknown> = {}) {
  return {
    id: "inv-1",
    organizationId: "org-1",
    organizationName: "Acme",
    inviterName: "Anna",
    name: "Mario Rossi",
    email: "mario@rossi.it",
    role: "member",
    moduleAccess: [{ module: "quotes", level: "write" }],
    status: "pending",
    expiresAt: future(),
    invitedById: "owner-1",
    issuedByPlatform: false,
    ...over,
  };
}

function inviter(over: Record<string, unknown> = {}) {
  return { id: "owner-1", role: "owner", isActive: true, moduleAccess: [], ...over };
}

beforeEach(() => {
  vi.resetAllMocks();
  m.repo.findByTokenHash.mockResolvedValue(invitation());
  m.repo.acceptInvitation.mockResolvedValue({ kind: "accepted", userId: "u-new" });
  m.repo.findInviterMember.mockResolvedValue(inviter());
  m.getEntitlements.mockResolvedValue({ writable: true });
  m.assertUserSeatAvailable.mockResolvedValue(undefined);
  m.isEmailRegistered.mockResolvedValue(false);
  m.withOrganization.mockImplementation(async (_org: string, fn: () => Promise<unknown>) => fn());
  m.writeAuditLog.mockResolvedValue(undefined);
});

describe("peekInvitation", () => {
  it("invito valido: nome dell'azienda e di chi ha invitato, e cerca per hash del token", async () => {
    expect(await peekInvitation(TOKEN)).toEqual({
      state: "valid",
      organizationName: "Acme",
      inviterName: "Anna",
      name: "Mario Rossi",
      email: "mario@rossi.it",
      role: "member",
    });
    expect(m.repo.findByTokenHash).toHaveBeenCalledWith(hashToken(TOKEN));
  });

  it("token sconosciuto o assurdo: solo 'invalid', senza toccare altro", async () => {
    m.repo.findByTokenHash.mockResolvedValue(null);
    expect(await peekInvitation(TOKEN)).toEqual({ state: "invalid" });
    expect(await peekInvitation("")).toEqual({ state: "invalid" });
    expect(await peekInvitation("x".repeat(500))).toEqual({ state: "invalid" });
    expect(m.getEntitlements).not.toHaveBeenCalled();
  });

  it.each([
    ["accepted", future(), "used"],
    ["revoked", future(), "revoked"],
    ["pending", new Date(Date.now() - 1000), "expired"],
  ])("stato %s: %s", async (status, expiresAt, state) => {
    m.repo.findByTokenHash.mockResolvedValue(invitation({ status, expiresAt }));
    expect(await peekInvitation(TOKEN)).toEqual({ state });
  });

  it("azienda bloccata: unavailable/locked, e lo stato si rilegge senza cache", async () => {
    m.getEntitlements.mockResolvedValue({ writable: false });
    expect(await peekInvitation(TOKEN)).toEqual({ state: "unavailable", reason: "locked" });
    expect(m.invalidateEntitlements).toHaveBeenCalledWith("org-1");
  });

  it("invito della piattaforma: vale se chi l'ha emesso e' ancora amministratore, senza guardare la membership", async () => {
    m.repo.findByTokenHash.mockResolvedValue(invitation({ issuedByPlatform: true, role: "owner" }));
    m.repo.findInviterMember.mockResolvedValue(null);
    m.repo.isActivePlatformAdmin.mockResolvedValue(true);
    expect(await peekInvitation(TOKEN)).toMatchObject({ state: "valid", role: "owner" });
    m.repo.isActivePlatformAdmin.mockResolvedValue(false);
    expect(await peekInvitation(TOKEN)).toEqual({ state: "unavailable", reason: "inviter" });
    expect(m.repo.findInviterMember).not.toHaveBeenCalled();
  });

  it.each([
    ["non e' piu' nell'azienda o e' disattivato", null, {}],
    ["e' stato disattivato", inviter({ isActive: false }), {}],
    ["e' stato declassato a member e l'invito e' da admin", inviter({ role: "member" }), { role: "admin" }],
    ["e' un admin e l'invito e' da owner", inviter({ role: "admin" }), { role: "owner" }],
    [
      "e' un admin e l'invito ha permessi per modulo",
      inviter({ role: "admin" }),
      { moduleAccess: [{ module: "quotes", level: "write" }] },
    ],
    [
      "non ha piu' il permesso di gestire gli utenti",
      inviter({ role: "member", moduleAccess: [{ module: "users", level: "read" }] }),
      {},
    ],
  ])("chi ha invitato %s: unavailable/inviter", async (_nome, member, invitationOver) => {
    m.repo.findInviterMember.mockResolvedValue(member);
    m.repo.findByTokenHash.mockResolvedValue(invitation(invitationOver));
    expect(await peekInvitation(TOKEN)).toEqual({ state: "unavailable", reason: "inviter" });
    expect(await acceptInvitationWithPassword({ token: TOKEN, password: "password-lunga" })).toEqual({
      ok: false,
      state: "unavailable",
    });
    expect(m.repo.acceptInvitation).not.toHaveBeenCalled();
    expect(m.repo.findInviterMember).toHaveBeenCalledWith("owner-1", "org-1");
  });

  it("un admin che ha invitato un member senza permessi per modulo puo' ancora farlo", async () => {
    m.repo.findInviterMember.mockResolvedValue(inviter({ role: "admin" }));
    m.repo.findByTokenHash.mockResolvedValue(invitation({ moduleAccess: [] }));
    expect(await peekInvitation(TOKEN)).toMatchObject({ state: "valid" });
  });

  it("posti finiti: unavailable/seats; altri errori non si nascondono", async () => {
    m.assertUserSeatAvailable.mockRejectedValue(new UserLimitError(3));
    expect(await peekInvitation(TOKEN)).toEqual({ state: "unavailable", reason: "seats" });
    m.assertUserSeatAvailable.mockRejectedValue(new Error("db giu'"));
    await expect(peekInvitation(TOKEN)).rejects.toThrow("db giu'");
  });

  it("email gia' registrata: email_taken", async () => {
    m.isEmailRegistered.mockResolvedValue(true);
    expect(await peekInvitation(TOKEN)).toEqual({ state: "email_taken" });
  });

  it("email registrata dall'accettazione di questo stesso invito: 'used', non 'email_taken'", async () => {
    m.isEmailRegistered.mockResolvedValue(true);
    m.repo.findByTokenHash.mockResolvedValueOnce(invitation()).mockResolvedValueOnce(invitation({ status: "accepted" }));
    expect(await peekInvitation(TOKEN)).toEqual({ state: "used" });
  });
});

describe("acceptInvitationWithPassword", () => {
  it("accettato: passa al repository hash, nome dell'invito e permessi, poi scrive l'audit senza il token", async () => {
    expect(await acceptInvitationWithPassword({ token: TOKEN, password: "Password123" })).toEqual({
      ok: true,
      email: "mario@rossi.it",
    });
    const call = m.repo.acceptInvitation.mock.calls[0]![0];
    expect(call.passwordHash).toBe("hash:Password123");
    expect(call.name).toBe("Mario Rossi");
    expect(call.grants).toEqual([{ module: "quotes", level: "write" }]);
    expect(m.withOrganization).toHaveBeenCalledWith("org-1", expect.any(Function));
    const audit = m.writeAuditLog.mock.calls[0]![0];
    expect(audit).toMatchObject({ userId: "u-new", action: "invitation.accepted", entityType: "Invitation", entityId: "inv-1" });
    expect(JSON.stringify(audit)).not.toContain(TOKEN);
    expect(JSON.stringify(audit)).not.toContain(hashToken(TOKEN));
  });

  it("il nome scelto da chi accetta vince su quello dell'invito; vuoto = quello dell'invito", async () => {
    await acceptInvitationWithPassword({ token: TOKEN, password: "Password123", name: "  Mario R.  " });
    expect(m.repo.acceptInvitation.mock.calls[0]![0].name).toBe("Mario R.");
    await acceptInvitationWithPassword({ token: TOKEN, password: "Password123", name: "   " });
    expect(m.repo.acceptInvitation.mock.calls[1]![0].name).toBe("Mario Rossi");
  });

  it("nome scelto non ammesso: errore di campo, nulla viene accettato", async () => {
    expect(await acceptInvitationWithPassword({ token: TOKEN, password: "Password123", name: "www.truffa.example" })).toEqual({
      ok: false,
      state: "invalid_name",
    });
    expect(m.repo.acceptInvitation).not.toHaveBeenCalled();
  });

  it("password debole: rifiutata prima di leggere l'invito", async () => {
    expect(await acceptInvitationWithPassword({ token: TOKEN, password: "corta" })).toEqual({
      ok: false,
      state: "weak_password",
    });
    expect(await acceptInvitationWithPassword({ token: TOKEN, password: 12345678 })).toEqual({
      ok: false,
      state: "weak_password",
    });
    expect(m.repo.findByTokenHash).not.toHaveBeenCalled();
    expect(m.repo.acceptInvitation).not.toHaveBeenCalled();
  });

  it("permessi non piu' validi o 'gestione utenti' non si copiano; uno solo per modulo", async () => {
    m.repo.findByTokenHash.mockResolvedValue(
      invitation({
        moduleAccess: [
          { module: "quotes", level: "write" },
          { module: "quotes", level: "read" },
          { module: "users", level: "manage" },
          { module: "modulo-che-non-esiste", level: "write" },
          { module: "invoices", level: "boh" },
        ],
      }),
    );
    await acceptInvitationWithPassword({ token: TOKEN, password: "Password123" });
    expect(m.repo.acceptInvitation.mock.calls[0]![0].grants).toEqual([{ module: "quotes", level: "write" }]);
  });

  it.each([
    ["accepted", future(), "used"],
    ["revoked", future(), "revoked"],
    ["pending", new Date(Date.now() - 1000), "expired"],
  ])("invito %s: rifiutato, nulla creato", async (status, expiresAt, state) => {
    m.repo.findByTokenHash.mockResolvedValue(invitation({ status, expiresAt }));
    expect(await acceptInvitationWithPassword({ token: TOKEN, password: "Password123" })).toEqual({ ok: false, state });
    expect(m.repo.acceptInvitation).not.toHaveBeenCalled();
    expect(m.writeAuditLog).not.toHaveBeenCalled();
  });

  it("azienda bloccata o posti pieni: unavailable, nulla creato", async () => {
    m.getEntitlements.mockResolvedValue({ writable: false });
    expect(await acceptInvitationWithPassword({ token: TOKEN, password: "Password123" })).toEqual({
      ok: false,
      state: "unavailable",
    });
    m.getEntitlements.mockResolvedValue({ writable: true });
    m.assertUserSeatAvailable.mockRejectedValue(new UserLimitError(2));
    expect(await acceptInvitationWithPassword({ token: TOKEN, password: "Password123" })).toEqual({
      ok: false,
      state: "unavailable",
    });
    expect(m.repo.acceptInvitation).not.toHaveBeenCalled();
  });

  it("l'esito del repository si ripete uguale: used, revoked, expired, email_taken (anche il P2002), senza audit", async () => {
    for (const kind of ["used", "revoked", "expired", "email_taken"]) {
      m.repo.acceptInvitation.mockResolvedValueOnce({ kind });
      expect(await acceptInvitationWithPassword({ token: TOKEN, password: "Password123" })).toEqual({
        ok: false,
        state: kind,
      });
    }
    expect(m.writeAuditLog).not.toHaveBeenCalled();
  });
});

describe("chosenName", () => {
  it("accetta un nome normale e lo ripulisce", () => {
    expect(chosenName("  Mario   R. ", "Invito")).toBe("Mario R.");
  });

  it.each(["", "   ", undefined, "Mario\nRossi", "Mario\u0007Rossi", "http://truffa.example", "www.truffa.example", "x".repeat(101)])(
    "un nome non ammesso (%j) lascia quello dell'invito",
    (raw) => {
      expect(chosenName(raw, "Invito")).toBe("Invito");
    },
  );
});
