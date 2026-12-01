// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const action = vi.fn();
vi.mock("./actions", () => ({ requestOrganizationDeletionAction: (i: unknown) => action(i) }));

import { DeleteOrganizationCard } from "./delete-organization-card";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("DeleteOrganizationCard", () => {
  it("spiega cosa succede e chiede nome e password", () => {
    render(<DeleteOrganizationCard organizationName="Acme" graceDays={14} returnTo="/x#y" hasPassword needsCode={false} />);
    expect(screen.getByText(/per 14 giorni/)).toBeTruthy();
    expect(screen.getByText(/account dei colleghi/)).toBeTruthy();
    expect(screen.getByLabelText(/nome dell'azienda: Acme/)).toBeTruthy();
    expect(screen.getByLabelText("La tua password")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Password dimenticata" })).toBeNull();
    expect(screen.queryByLabelText("Codice a due passaggi")).toBeNull();
  });

  it("senza password: il rimando a Password dimenticata; con il secondo passo: il codice", () => {
    render(<DeleteOrganizationCard organizationName="Acme" graceDays={14} returnTo="/x#y" hasPassword={false} needsCode />);
    expect(screen.getByRole("link", { name: "Password dimenticata" }).getAttribute("href")).toBe("/password-dimenticata");
    expect(screen.queryByLabelText("La tua password")).toBeNull();
    expect(screen.getByLabelText("Codice a due passaggi")).toBeTruthy();
  });

  it("senza nome il pulsante resta spento; con nome e password invia", async () => {
    action.mockResolvedValue(undefined);
    render(<DeleteOrganizationCard organizationName="Acme" graceDays={14} returnTo="/x#y" hasPassword needsCode={false} />);
    const button = screen.getByRole("button", { name: "Cancella l'azienda" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/nome dell'azienda/), { target: { value: "Acme" } });
    fireEvent.change(screen.getByLabelText("La tua password"), { target: { value: "segreta" } });
    fireEvent.click(button);
    await waitFor(() => expect(action).toHaveBeenCalledWith({ confirmName: "Acme", password: "segreta", code: undefined }));
  });

  it("mostra l'errore dell'azione", async () => {
    action.mockResolvedValue({ ok: false, error: "Password non corretta" });
    render(<DeleteOrganizationCard organizationName="Acme" graceDays={14} returnTo="/x#y" hasPassword needsCode={false} />);
    fireEvent.change(screen.getByLabelText(/nome dell'azienda/), { target: { value: "Acme" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancella l'azienda" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Password non corretta");
  });
});
