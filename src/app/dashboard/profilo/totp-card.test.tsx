// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const m = vi.hoisted(() => ({
  refresh: vi.fn(),
  begin: vi.fn(),
  confirm: vi.fn(),
  regenerate: vi.fn(),
  disable: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: m.refresh, push: vi.fn() }) }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./totp-actions", () => ({
  beginTotpEnrollmentAction: m.begin,
  confirmTotpEnrollmentAction: m.confirm,
  regenerateTotpCodesAction: m.regenerate,
  disableTotpAction: m.disable,
}));

import { TotpCard } from "./totp-card";

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const CODES = Array.from({ length: 10 }, (_, i) => `AAAA${i}-BBBB${i}`);

describe("TotpCard spenta", () => {
  it("spiega e offre Attiva; niente Disattiva ne' Rigenera", () => {
    render(<TotpCard enabled={false} since={null} unusedRecoveryCodes={0} mandatory={false} />);
    expect(screen.getByRole("button", { name: "Attiva" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Disattiva" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rigenera i codici di recupero" })).toBeNull();
  });

  it("tre stati: segreto e QR, poi i dieci codici una volta sola, poi il ridisegno della pagina", async () => {
    m.begin.mockResolvedValue({ secret: "JBSWY3DPEHPK3PXP", qrSvg: "<svg/>" });
    m.confirm.mockResolvedValue({ recoveryCodes: CODES });
    render(<TotpCard enabled={false} since={null} unusedRecoveryCodes={0} mandatory={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Attiva" }));
    expect((await screen.findByTestId("totp-secret")).textContent).toBe("JBSWY3DPEHPK3PXP");
    expect(screen.getByAltText("QR code per l'app di autenticazione")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Codice"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Conferma" }));
    const list = await screen.findByRole("list", { name: "Codici di recupero" });
    expect(list.querySelectorAll("li")).toHaveLength(10);
    // Il segreto non e' piu' in pagina.
    expect(screen.queryByTestId("totp-secret")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Ho salvato i codici" }));
    expect(m.refresh).toHaveBeenCalled();
  });

  it("codice sbagliato: errore inline e si resta sul modulo", async () => {
    m.begin.mockResolvedValue({ secret: "JBSWY3DPEHPK3PXP", qrSvg: "<svg/>" });
    m.confirm.mockResolvedValue({ error: "Codice non valido o troppi tentativi" });
    render(<TotpCard enabled={false} since={null} unusedRecoveryCodes={0} mandatory={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Attiva" }));
    await screen.findByTestId("totp-secret");
    fireEvent.change(screen.getByLabelText("Codice"), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Conferma" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Codice non valido o troppi tentativi");
  });

  it("l'attivazione che non parte mostra l'errore e riprova", async () => {
    m.begin.mockResolvedValue({ error: "Il secondo fattore è già attivo" });
    render(<TotpCard enabled={false} since={null} unusedRecoveryCodes={0} mandatory={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Attiva" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Il secondo fattore è già attivo");
    expect(screen.getByRole("button", { name: "Attiva" })).toBeTruthy();
  });
});

describe("TotpCard accesa", () => {
  it("data di attivazione, codici non usati, Rigenera e Disattiva", () => {
    render(<TotpCard enabled since="14/10/2026" unusedRecoveryCodes={7} mandatory={false} />);
    expect(screen.getByText(/Attivo dal 14\/10\/2026/)).toBeTruthy();
    expect(screen.getByText(/Codici di recupero non usati: 7/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Rigenera i codici di recupero" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Disattiva" })).toBeTruthy();
  });

  it("amministratore della piattaforma: niente Disattiva, resta Rigenera, c'e' la spiegazione", () => {
    render(<TotpCard enabled since="14/10/2026" unusedRecoveryCodes={7} mandatory />);
    expect(screen.queryByRole("button", { name: "Disattiva" })).toBeNull();
    expect(screen.getByRole("button", { name: "Rigenera i codici di recupero" })).toBeTruthy();
    expect(screen.getByText(/obbligatorio per gli amministratori della piattaforma/)).toBeTruthy();
  });

  it("Disattiva apre la conferma che chiede un codice e dice che si esce", () => {
    render(<TotpCard enabled since="14/10/2026" unusedRecoveryCodes={7} mandatory={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Disattiva" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByLabelText("Codice dell'app o codice di recupero")).toBeTruthy();
    expect(screen.getByText(/chiudiamo tutte le sessioni/)).toBeTruthy();
  });

  it("la disattivazione con un codice sbagliato mostra l'errore", async () => {
    m.disable.mockResolvedValue({ error: "Codice non valido o troppi tentativi" });
    render(<TotpCard enabled since="14/10/2026" unusedRecoveryCodes={7} mandatory={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Disattiva" }));
    fireEvent.change(screen.getByLabelText("Codice dell'app o codice di recupero"), { target: { value: "000000" } });
    const dialog = screen.getByRole("dialog");
    fireEvent.click(dialog.querySelector("button[type=submit]")!);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Codice non valido o troppi tentativi"));
  });

  it("chiudendo e riaprendo il dialogo l'errore vecchio non c'e' piu'", async () => {
    m.disable.mockResolvedValue({ error: "Codice non valido o troppi tentativi" });
    render(<TotpCard enabled since="14/10/2026" unusedRecoveryCodes={7} mandatory={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Disattiva" }));
    fireEvent.change(screen.getByLabelText("Codice dell'app o codice di recupero"), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("dialog").querySelector("button[type=submit]")!);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Disattiva" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("la rigenerazione mostra i nuovi codici una volta e poi ridisegna", async () => {
    m.regenerate.mockResolvedValue({ recoveryCodes: CODES });
    render(<TotpCard enabled since="14/10/2026" unusedRecoveryCodes={7} mandatory={false} />);
    fireEvent.change(screen.getByLabelText("Codice dell'app"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Rigenera i codici di recupero" }));
    expect((await screen.findByRole("list", { name: "Codici di recupero" })).querySelectorAll("li")).toHaveLength(10);
    fireEvent.click(screen.getByRole("button", { name: "Ho salvato i codici" }));
    expect(m.refresh).toHaveBeenCalled();
    expect(screen.queryByRole("list", { name: "Codici di recupero" })).toBeNull();
  });
});
