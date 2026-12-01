// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@/modules/platform/platform.actions", () => ({
  setRegistrationSwitchAction: vi.fn(),
  saveRegistrationLegalAction: vi.fn(),
  saveRegistrationCapAction: vi.fn(),
  savePlanAction: vi.fn(),
  savePlatformSettingsAction: vi.fn(),
}));

import { RegistrationActivityCard, SwitchCard } from "./registration-forms";

afterEach(cleanup);

const props = { kind: "email" as const, title: "Registrazione con email", description: "d" };

describe("SwitchCard", () => {
  it("chiusa e a posto: badge Chiusa, nessun elenco, si puo' aprire", () => {
    render(<SwitchCard {...props} open={false} missing={[]} />);
    expect(screen.getByText("Chiusa")).toBeTruthy();
    expect(screen.queryByText(/manca/i)).toBeNull();
    expect((screen.getByRole("button", { name: "Apri la registrazione" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("chiusa con qualcosa che manca: elenco e apertura bloccata", () => {
    render(<SwitchCard {...props} open={false} missing={["Posta in uscita non configurata (SMTP)"]} />);
    expect(screen.getByText("Per aprire manca:")).toBeTruthy();
    expect(screen.getByText("Posta in uscita non configurata (SMTP)")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Apri la registrazione" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("aperta e a posto: badge Aperta, nessun elenco", () => {
    render(<SwitchCard {...props} open missing={[]} />);
    expect(screen.getByText("Aperta")).toBeTruthy();
    expect(screen.queryByText(/manca/i)).toBeNull();
  });

  it("aperta ma con una precondizione caduta: Accesa ma ferma, elenco visibile, si puo' ancora chiudere", () => {
    render(<SwitchCard {...props} open missing={["La fascia di prova \"Team\" ha ancora valori provvisori"]} />);
    expect(screen.getByText("Accesa ma ferma")).toBeTruthy();
    expect(screen.queryByText("Aperta")).toBeNull();
    expect(screen.getByText("Le registrazioni sono ferme finché manca:")).toBeTruthy();
    expect(screen.getByText(/valori provvisori/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Chiudi la registrazione" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("RegistrationActivityCard", () => {
  it("mostra in attesa, aziende contro il tetto e l'ultimo tetto raggiunto", () => {
    render(
      <RegistrationActivityCard
        activity={{
          pending: 4,
          recentOrganizations: 7,
          lastCapReachedAt: new Date("2026-10-14T08:30:00Z"),
          lastRequestsCapReachedAt: new Date("2026-10-13T09:15:00Z"),
        }}
        dailyCap={20}
      />,
    );
    expect(screen.getByText("In attesa di conferma").nextElementSibling?.textContent).toBe("4");
    expect(screen.getByText("Aziende nuove nelle ultime 24 ore").nextElementSibling?.textContent).toContain("7");
    expect(screen.getByText("Aziende nuove nelle ultime 24 ore").nextElementSibling?.textContent).toContain("di 20");
    expect(screen.getByText("Ultimo tetto raggiunto").nextElementSibling?.textContent).toContain("14/10/2026");
    expect(screen.getByText("Ultimo contatore delle richieste esaurito").nextElementSibling?.textContent).toContain("13/10/2026");
  });

  it("senza tetto raggiunto dice Mai", () => {
    render(<RegistrationActivityCard activity={{ pending: 0, recentOrganizations: 0, lastCapReachedAt: null, lastRequestsCapReachedAt: null }} dailyCap={20} />);
    expect(screen.getAllByText("Mai")).toHaveLength(2);
  });
});
