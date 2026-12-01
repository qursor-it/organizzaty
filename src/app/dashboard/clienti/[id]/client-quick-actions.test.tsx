// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ClientQuickActions } from "./client-quick-actions";
import { CLIENT_ATTACHMENTS_OPEN_PICKER } from "./client-attachments-event";

// I dialog veri montano form, editor e server action dei rispettivi moduli, e
// qui arrivano comunque per import dinamico (si caricano al primo click): qui
// interessa solo quali azioni compaiono nella riga e cosa fa il click.
vi.mock("@/app/dashboard/preventivi/quote-create-dialog", () => ({
  QuoteCreateDialog: () => null,
}));
vi.mock("@/app/dashboard/fatture/invoice-create-dialog", () => ({
  InvoiceCreateDialog: () => null,
}));
vi.mock("@/app/dashboard/calendario/event-dialog", () => ({
  EventDialog: () => null,
}));
vi.mock("@/app/dashboard/note/note-create-dialog", () => ({
  NoteCreateDialog: () => null,
}));

afterEach(cleanup);

const billing = { users: [], currentUserName: "Andrea", defaultTaxRate: 22, invoicingMode: "professionista" as const };

function renderActions(over: Partial<Parameters<typeof ClientQuickActions>[0]> = {}) {
  return render(
    <ClientQuickActions
      clientId="c1"
      clientName="Bianchi Arredamenti S.r.l."
      manage
      canQuotes
      canInvoices
      canEvents
      canCommunications
      billing={billing}
      calendarUsers={[]}
      {...over}
    />,
  );
}

describe("ClientQuickActions", () => {
  it("senza il modulo comunicazioni il pulsante Comunicazione non c'e'", () => {
    renderActions({ canCommunications: false });
    expect(screen.queryByRole("button", { name: "Comunicazione" })).toBeNull();
  });


  it("con i permessi mostra anche le azioni economiche e l'evento", () => {
    renderActions();

    expect(screen.getByRole("button", { name: "Preventivo" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fattura" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Evento" })).toBeTruthy();
  });

  it("senza permessi economici né calendario restano le azioni di tutti", () => {
    renderActions({
      canQuotes: false,
      canInvoices: false,
      canEvents: false,
      billing: null,
      calendarUsers: null,
    });

    expect(screen.queryByRole("button", { name: "Preventivo" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Fattura" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Evento" })).toBeNull();
    // «Nuova nota» due volte: il bottone della riga e il FAB mobile.
    expect(screen.getAllByRole("button", { name: "Nuova nota" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Comunicazione" })).toBeTruthy();
  });

  it("«Carica allegato» comanda il file picker della card allegati, o ci porta senza gestione", () => {
    const opened = vi.fn();
    window.addEventListener(CLIENT_ATTACHMENTS_OPEN_PICKER, opened);

    renderActions();
    fireEvent.click(screen.getByRole("button", { name: "Carica allegato" }));
    expect(opened).toHaveBeenCalledTimes(1);

    cleanup();
    renderActions({ manage: false });
    const link = screen.getByRole("link", { name: "Carica allegato" });
    expect(link.getAttribute("href")).toBe("#allegati");

    window.removeEventListener(CLIENT_ATTACHMENTS_OPEN_PICKER, opened);
  });
});
