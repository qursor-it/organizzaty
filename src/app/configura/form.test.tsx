// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const action = vi.hoisted(() => vi.fn());
vi.mock("./actions", () => ({ performSetupAction: action }));

import { SetupForm } from "./form";

afterEach(() => {
  cleanup();
  action.mockReset();
});

describe("SetupForm", () => {
  it("mostra i quattro campi con le etichette in italiano", () => {
    render(<SetupForm />);
    for (const label of ["Nome dell'azienda", "Il tuo nome", "Email", "Password"]) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
  });

  it("senza codice richiesto il campo non c'e'", () => {
    render(<SetupForm />);
    expect(screen.queryByLabelText("Codice di configurazione")).toBeNull();
  });

  it("con il codice richiesto mostra il campo precompilato dalla query", () => {
    render(<SetupForm tokenRequired initialToken="abc123" />);
    expect((screen.getByLabelText("Codice di configurazione") as HTMLInputElement).value).toBe("abc123");
  });

  it("mostra l'errore del campo password e rimette i campi scritti, non la password", async () => {
    action.mockResolvedValue({
      error: "Controlla i campi evidenziati.",
      fieldErrors: { password: "La password deve avere almeno 8 caratteri" },
      values: { organizationName: "Acme", name: "Mario", email: "mario@rossi.it" },
    });
    render(<SetupForm />);
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: /Completa la configurazione/ }).closest("form")!);
    });
    expect(screen.getByText("La password deve avere almeno 8 caratteri")).toBeTruthy();
    expect((screen.getByLabelText("Il tuo nome") as HTMLInputElement).value).toBe("Mario");
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("");
  });
});
