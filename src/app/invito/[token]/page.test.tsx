// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const peek = vi.fn();
vi.mock("@/modules/invitations/invitation.accept", () => ({ peekInvitation: (t: string) => peek(t) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("./actions", () => ({ acceptInvitationAction: vi.fn() }));
vi.mock("next/image", () => ({ default: () => null }));

import InvitationPage from "./page";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function show(token: string) {
  render(await InvitationPage({ params: Promise.resolve({ token }) }));
}

const valid = {
  state: "valid",
  organizationName: "Rossi Srl",
  inviterName: "Anna Bianchi",
  name: "Luisa",
  email: "luisa@example.it",
  role: "admin",
};

describe("pagina /invito/[token]", () => {
  it("invito valido: azienda, chi invita e ruolo, poi nome e password con conferma", async () => {
    peek.mockResolvedValue(valid);
    await show("tok-123");
    expect(screen.getByText("Entra in Rossi Srl")).toBeTruthy();
    expect(screen.getByText(/Anna Bianchi ti ha invitato come admin/)).toBeTruthy();
    expect((screen.getByLabelText("Nome") as HTMLInputElement).value).toBe("Luisa");
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(screen.getByLabelText("Conferma la password")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Crea l'account" })).toBeTruthy();
  });

  it("il token sta solo nel campo nascosto, in nessun link", async () => {
    peek.mockResolvedValue(valid);
    await show("tok-123");
    const links = Array.from(document.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? "");
    expect(links.some((h) => h.includes("tok-123"))).toBe(false);
    expect(document.querySelector<HTMLInputElement>('input[name="token"]')?.value).toBe("tok-123");
  });

  it("token sconosciuto o scaduto: un solo messaggio, senza nomi", async () => {
    for (const state of ["invalid", "expired"]) {
      peek.mockResolvedValue({ state });
      await show("x");
      expect(screen.getByText("Invito non valido o scaduto.")).toBeTruthy();
      expect(screen.getByText("Chiedi un nuovo invito a chi ti ha invitato.")).toBeTruthy();
      expect(screen.queryByLabelText("Password")).toBeNull();
      cleanup();
    }
  });

  it("invito gia' usato", async () => {
    peek.mockResolvedValue({ state: "used" });
    await show("x");
    expect(screen.getByText("Invito non valido o già usato.")).toBeTruthy();
  });

  it("invito revocato", async () => {
    peek.mockResolvedValue({ state: "revoked" });
    await show("x");
    expect(screen.getByText(/Invito non valido: è stato annullato/)).toBeTruthy();
    expect(screen.getByText("Chiedi un nuovo invito a chi ti ha invitato.")).toBeTruthy();
  });

  it("email gia' registrata: rimanda al login", async () => {
    peek.mockResolvedValue({ state: "email_taken" });
    await show("x");
    expect(screen.getByText("Questa email ha già un account: accedi con quello.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Vai all'accesso" }).getAttribute("href")).toBe("/login");
  });

  it.each(["locked", "seats"])("azienda non disponibile (%s): stesso messaggio, senza dire perche'", async (reason) => {
    peek.mockResolvedValue({ state: "unavailable", reason });
    await show("x");
    expect(
      screen.getByText("L'azienda non può ancora accettare nuovi utenti: contatta chi ti ha invitato."),
    ).toBeTruthy();
    expect(screen.queryByText(/bloccat|posti|limite/i)).toBeNull();
  });

  it("se il controllo lancia (per esempio manca il piano) mostra un errore generico, non un 500", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    peek.mockRejectedValue(new Error("Subscription mancante"));
    await show("x");
    expect(screen.getByText(/Non siamo riusciti a controllare l'invito/)).toBeTruthy();
    log.mockRestore();
  });

});
