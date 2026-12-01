// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const m = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  isRegistrationOpen: vi.fn(),
  preview: vi.fn(),
  dropDead: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: m.getCurrentUser }));
vi.mock("@/modules/registration/registration.settings", () => ({ isRegistrationOpen: m.isRegistrationOpen }));
vi.mock("@/modules/registration/registration.service", () => ({ previewRegistration: m.preview }));
vi.mock("@/modules/support/support.stale", () => ({ dropDeadSupportCookie: m.dropDead }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/app/dashboard/_components/logout-action", () => ({ logoutAction: vi.fn() }));
vi.mock("./actions", () => ({ confirmRegistrationAction: vi.fn(), resendRegistrationAction: vi.fn() }));
vi.mock("next/image", () => ({ default: () => null }));

import ConfirmRegistrationPage from "./page";

beforeEach(() => {
  m.getCurrentUser.mockResolvedValue(null);
  m.isRegistrationOpen.mockResolvedValue(true);
  m.preview.mockResolvedValue({ state: "valid", name: "Mario", email: "mario@rossi.it", organizationName: "Acme Srl" });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function show(token = "tok-123") {
  render(await ConfirmRegistrationPage({ params: Promise.resolve({ token }) }));
}

describe("pagina /registrati/conferma/[token]", () => {
  it("link valido: nome, email e azienda, poi password con conferma", async () => {
    await show();
    expect(screen.getByText("Mario")).toBeTruthy();
    expect(screen.getByText("mario@rossi.it")).toBeTruthy();
    expect(screen.getByText("Acme Srl")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(screen.getByLabelText("Conferma la password")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Crea l'account" })).toBeTruthy();
  });

  it("in GET si legge e basta: il servizio chiamato e' la sola anteprima", async () => {
    await show();
    expect(m.preview).toHaveBeenCalledWith("tok-123");
  });

  it("il token sta solo nel campo nascosto, in nessun link", async () => {
    await show();
    const links = Array.from(document.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? "");
    expect(links.some((h) => h.includes("tok-123"))).toBe(false);
    expect(document.querySelector<HTMLInputElement>('input[name="token"]')?.value).toBe("tok-123");
  });

  it("scaduto: il messaggio e il pulsante per un nuovo link, senza dati", async () => {
    m.preview.mockResolvedValue({ state: "expired" });
    await show();
    expect(screen.getByText("Il link è scaduto.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ricevi un nuovo link" })).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();
  });

  it("sconosciuto o gia' usato: messaggio generico con il link al login", async () => {
    m.preview.mockResolvedValue({ state: "invalid" });
    await show();
    expect(screen.getByText("Il link non è valido o è già stato usato.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Vai all'accesso" }).getAttribute("href")).toBe("/login");
  });

  it("registrazioni chiuse: messaggio dedicato e nessuna lettura della riga", async () => {
    m.isRegistrationOpen.mockResolvedValue(false);
    await show();
    expect(screen.getByText("Le registrazioni sono sospese, riprova più tardi.")).toBeTruthy();
    expect(m.preview).not.toHaveBeenCalled();
  });

  it("utente gia' dentro: messaggio e link alla dashboard, nessuna lettura della riga", async () => {
    m.getCurrentUser.mockResolvedValue({ id: "u1" });
    await show();
    expect(screen.getByText(/Hai già eseguito l'accesso/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Vai alla dashboard" }).getAttribute("href")).toBe("/dashboard");
    expect(m.preview).not.toHaveBeenCalled();
  });

  it("controllo che fallisce: riprova, mai un 500, e il token non va nel log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    m.preview.mockRejectedValue(new Error("db giu tok-123"));
    await show();
    expect(screen.getByText(/Riprova tra poco/)).toBeTruthy();
    expect(JSON.stringify(log.mock.calls)).not.toContain("tok-123");
    log.mockRestore();
  });

});
