// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const m = vi.hoisted(() => ({ reset: vi.fn() }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./totp-actions", () => ({ resetUserTotpAction: m.reset }));

import { TotpSection } from "./totp-section";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const MEMBERS = [
  { userId: "u1", name: "Anna Verdi", email: "anna@example.com", since: "14/10/2026", isPlatformAdmin: false },
  { userId: "u2", name: "Operatore Qursor", email: "op@example.com", since: "01/10/2026", isPlatformAdmin: true },
];

describe("sezione Codice a due passaggi della scheda", () => {
  it("nessun membro: lo dice", () => {
    render(<TotpSection organizationId="org1" members={[]} />);
    expect(screen.getByText("Nessun membro attivo ha attivato il codice a due passaggi.")).toBeTruthy();
  });

  it("elenca nome, email e data; la riga normale ha Azzera, quella dell'amministratore no", () => {
    render(<TotpSection organizationId="org1" members={MEMBERS} />);
    const anna = screen.getByRole("row", { name: /anna@example.com/ });
    expect(within(anna).getByText("14/10/2026")).toBeTruthy();
    expect(within(anna).getByRole("button", { name: "Azzera" })).toBeTruthy();
    const op = screen.getByRole("row", { name: /op@example.com/ });
    expect(within(op).queryByRole("button", { name: "Azzera" })).toBeNull();
    expect(within(op).getByText(/solo con lo script/)).toBeTruthy();
  });

  it("Azzera apre la conferma con il motivo obbligatorio (almeno 10 caratteri) e i campi nascosti giusti", () => {
    render(<TotpSection organizationId="org1" members={MEMBERS} />);
    fireEvent.click(within(screen.getByRole("row", { name: /anna@example.com/ })).getByRole("button", { name: "Azzera" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Azzerare il codice a due passaggi di anna@example.com/)).toBeTruthy();
    const reason = within(dialog).getByLabelText("Motivo (almeno 10 caratteri)") as HTMLInputElement;
    expect(reason.required).toBe(true);
    expect(reason.minLength).toBe(10);
    expect((dialog.querySelector("input[name=organizationId]") as HTMLInputElement).value).toBe("org1");
    expect((dialog.querySelector("input[name=userId]") as HTMLInputElement).value).toBe("u1");
    expect(within(dialog).getByRole("button", { name: "Azzera" })).toBeTruthy();
  });

  it("l'errore del servizio compare nella conferma", async () => {
    m.reset.mockResolvedValue({ error: "L'utente non è un membro attivo di questa azienda" });
    render(<TotpSection organizationId="org1" members={MEMBERS} />);
    fireEvent.click(within(screen.getByRole("row", { name: /anna@example.com/ })).getByRole("button", { name: "Azzera" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Motivo (almeno 10 caratteri)"), { target: { value: "Ha perso telefono e codici" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Azzera" }));
    expect((await screen.findByRole("alert")).textContent).toBe("L'utente non è un membro attivo di questa azienda");
  });
});
