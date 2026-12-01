// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const action = vi.fn();
vi.mock("./leave-organization-actions", () => ({ leaveOrganizationAction: (i: unknown) => action(i) }));

import { LeaveOrganizationCard } from "./leave-organization-card";

const counts = { personalRecords: 1, privateNotes: 2, personalEmails: 3, draftQuotesAsIssuer: 4, assignedTasks: 5 };
const base = { counts, lastOwner: false, keepsAccount: false, attachmentsOverCap: false, hasPassword: true, needsCode: false, returnTo: "/x#y" };

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("LeaveOrganizationCard", () => {
  it("riepilogo e link di scaricamento", () => {
    render(<LeaveOrganizationCard {...base} />);
    expect(screen.getByText(/account viene cancellato/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Scarica l'archivio/ }).getAttribute("href")).toBe("/api/me/exit-export");
    expect(screen.queryByText(/superano 100 MB/)).toBeNull();
  });

  it("con un'altra azienda: l'account resta; i task restano a Ex membro", () => {
    render(<LeaveOrganizationCard {...base} keepsAccount />);
    expect(screen.getByText(/il tuo account resta per le altre aziende/)).toBeTruthy();
    expect(screen.queryByText(/account viene cancellato/)).toBeNull();
    expect(screen.getByText(/restano assegnati a "Ex membro"/)).toBeTruthy();
  });

  it("avviso se gli allegati superano 100 MB", () => {
    render(<LeaveOrganizationCard {...base} attachmentsOverCap />);
    expect(screen.getByText(/superano 100 MB/)).toBeTruthy();
  });

  it("ultimo owner: il blocco e niente modulo", () => {
    render(<LeaveOrganizationCard {...base} lastOwner />);
    expect(screen.getByText(/passa la proprietà o cancella l'azienda/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Lascia l'azienda" })).toBeNull();
  });

  it("senza password: il rimando a Password dimenticata; con il secondo passo: il codice; campi vuoti", () => {
    render(<LeaveOrganizationCard {...base} hasPassword={false} needsCode />);
    expect(screen.getByRole("link", { name: "Password dimenticata" }).getAttribute("href")).toBe("/password-dimenticata");
    expect(screen.queryByLabelText("La tua password")).toBeNull();
    expect(screen.getByLabelText("Codice a due passaggi")).toBeTruthy();
    expect((screen.getByLabelText("Riscrivi la tua email") as HTMLInputElement).value).toBe("");
  });

  it("il pulsante resta spento finche' non si sceglie una strada", async () => {
    action.mockResolvedValue(undefined);
    render(<LeaveOrganizationCard {...base} />);
    const button = screen.getByRole("button", { name: "Lascia l'azienda" }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText("Riscrivi la tua email"), { target: { value: "a@b.it" } });
    fireEvent.change(screen.getByLabelText("La tua password"), { target: { value: "segreta" } });
    expect(button.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Esco senza scaricare i miei dati"));
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() =>
      expect(action).toHaveBeenCalledWith({
        confirmEmail: "a@b.it",
        password: "segreta",
        code: undefined,
        exportConfirmed: false,
        skipExport: true,
      }),
    );
  });

  it("mostra l'errore dell'azione", async () => {
    action.mockResolvedValue({ ok: false, error: "Password non corretta" });
    render(<LeaveOrganizationCard {...base} />);
    fireEvent.click(screen.getByLabelText("Ho scaricato l'archivio"));
    fireEvent.change(screen.getByLabelText("Riscrivi la tua email"), { target: { value: "a@b.it" } });
    fireEvent.click(screen.getByRole("button", { name: "Lascia l'azienda" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Password non corretta");
  });
});
