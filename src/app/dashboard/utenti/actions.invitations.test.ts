import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireUser, createInvitation, resendInvitation, revokeInvitation } = vi.hoisted(() => ({
  requireUser: vi.fn(),
  createInvitation: vi.fn(),
  resendInvitation: vi.fn(),
  revokeInvitation: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireUser }));
vi.mock("@/modules/invitations/invitation.service", () => ({ createInvitation, resendInvitation, revokeInvitation }));
vi.mock("@/modules/users/user.service", () => ({}));

import {
  ConflictError,
  OrganizationLockedError,
  PermissionDeniedError,
  RateLimitedError,
  UnauthorizedError,
  UserLimitError,
} from "@/lib/errors";
import { createInvitationAction, resendInvitationAction, revokeInvitationAction } from "./actions";

const actor = { id: "u1" };
const view = { id: "i1", email: "luisa@example.it", emailError: null };

function form(values: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue(actor);
});

describe("createInvitationAction", () => {
  it("passa al servizio nome, email, ruolo e solo i permessi diversi da nessuno", async () => {
    createInvitation.mockResolvedValue({ invitation: view, link: null });
    const grants = JSON.stringify([
      { module: "clients", level: "read" },
      { module: "notes", level: "none" },
    ]);
    const res = await createInvitationAction({}, form({ name: "Luisa", email: "luisa@example.it", role: "admin", grants }));
    expect(createInvitation).toHaveBeenCalledWith(actor, {
      name: "Luisa",
      email: "luisa@example.it",
      role: "admin",
      moduleAccess: [{ module: "clients", level: "read" }],
    });
    expect(res).toMatchObject({ ok: true, link: null, email: "luisa@example.it", emailError: null });
  });

  it("senza SMTP porta il link nella risposta", async () => {
    createInvitation.mockResolvedValue({ invitation: view, link: "https://app.example.it/invito/abc" });
    const res = await createInvitationAction({}, form({ name: "Luisa", email: "luisa@example.it" }));
    expect(res.link).toBe("https://app.example.it/invito/abc");
  });

  it("riporta l'email non partita senza far fallire l'azione", async () => {
    createInvitation.mockResolvedValue({ invitation: { ...view, emailError: "ETIMEDOUT" }, link: null });
    const res = await createInvitationAction({}, form({ name: "L", email: "luisa@example.it" }));
    expect(res).toMatchObject({ ok: true, emailError: "ETIMEDOUT" });
  });

  it("usa requireUser senza allowLocked: un'azienda bloccata non invita", async () => {
    createInvitation.mockResolvedValue({ invitation: view, link: null });
    await createInvitationAction({}, form({ name: "L", email: "luisa@example.it" }));
    expect(requireUser).toHaveBeenCalledWith();
  });

  it("una griglia non valida diventa nessun permesso, non un errore", async () => {
    createInvitation.mockResolvedValue({ invitation: view, link: null });
    await createInvitationAction({}, form({ name: "L", email: "luisa@example.it", grants: "{non json" }));
    expect(createInvitation.mock.calls[0]![1].moduleAccess).toEqual([]);
  });

  it.each([
    ["email gia' registrata", new ConflictError("Questa email ha già un account su Organizzaty."), /ha già un account/],
    ["limite utenti", new UserLimitError(5), /limite di 5 utenti/],
    ["azienda bloccata", new OrganizationLockedError("locked", null), /prova è finita/],
    ["troppe richieste", new RateLimitedError("Troppi inviti in poco tempo: riprova più tardi.", 1000), /Troppi inviti/],
    ["permesso negato", new PermissionDeniedError("Solo l'owner può dare permessi per modulo"), /Solo l'owner/],
    ["non autenticato", new UnauthorizedError(), /Autenticazione richiesta/],
  ])("%s: messaggio chiaro, mai un'eccezione", async (_nome, error, atteso) => {
    createInvitation.mockRejectedValue(error);
    const res = await createInvitationAction({}, form({ name: "L", email: "luisa@example.it" }));
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(atteso);
  });

  it("un errore imprevisto non espone dettagli", async () => {
    createInvitation.mockRejectedValue(new Error("password=segreta"));
    const res = await createInvitationAction({}, form({ name: "L", email: "luisa@example.it" }));
    expect(res.error).toBe("Si è verificato un errore imprevisto");
  });
});

describe("resendInvitationAction", () => {
  it("rinvia e porta il link solo se il servizio lo da'", async () => {
    resendInvitation.mockResolvedValue({ invitation: view, link: "https://app.example.it/invito/xyz" });
    const res = await resendInvitationAction("i1");
    expect(resendInvitation).toHaveBeenCalledWith(actor, "i1");
    expect(res).toMatchObject({ ok: true, link: "https://app.example.it/invito/xyz" });
  });

  it("errori del servizio come messaggio", async () => {
    resendInvitation.mockRejectedValue(new ConflictError("L'invito è già stato accettato"));
    expect(await resendInvitationAction("i1")).toEqual({ ok: false, error: "L'invito è già stato accettato" });
  });
});

describe("revokeInvitationAction", () => {
  it("revoca", async () => {
    revokeInvitation.mockResolvedValue(undefined);
    expect(await revokeInvitationAction("i1")).toEqual({ ok: true, message: "Invito revocato" });
    expect(revokeInvitation).toHaveBeenCalledWith(actor, "i1");
  });

  it("azienda bloccata: 402 come messaggio", async () => {
    requireUser.mockRejectedValue(new OrganizationLockedError("locked", null));
    const res = await revokeInvitationAction("i1");
    expect(res.ok).toBe(false);
    expect(revokeInvitation).not.toHaveBeenCalled();
  });
});
