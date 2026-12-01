// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ProjectQuickActions } from "./project-quick-actions";
import { PROJECT_ATTACHMENTS_OPEN_PICKER, PROJECT_TASK_ADD_INPUT_ID } from "./project-events";

// I dialog veri montano form, editor e server action dei rispettivi moduli e
// arrivano comunque per import dinamico al primo click: qui interessa solo
// quali azioni compaiono e cosa fa il click.
vi.mock("@/app/dashboard/preventivi/quote-create-dialog", () => ({ QuoteCreateDialog: () => null }));
vi.mock("@/app/dashboard/fatture/invoice-create-dialog", () => ({ InvoiceCreateDialog: () => null }));
vi.mock("@/app/dashboard/calendario/event-dialog", () => ({ EventDialog: () => null }));
vi.mock("@/app/dashboard/note/note-create-dialog", () => ({ NoteCreateDialog: () => null }));
vi.mock("@/app/dashboard/spese/expense-create-dialog", () => ({ ExpenseCreateDialog: () => null }));

afterEach(cleanup);

const billing = { users: [], currentUserName: "Andrea", defaultTaxRate: 22, invoicingMode: "professionista" as const };
const expenses = { categories: [], accounts: [], suppliers: [], defaultDate: "2026-09-23" };

function renderActions(over: Partial<Parameters<typeof ProjectQuickActions>[0]> = {}) {
  return render(
    <ProjectQuickActions
      projectId="p1"
      clientId="c1"
      clientName="Rossi Srl"
      canAddTask
      canUpload
      canQuotes
      canInvoices
      canEvents
      billing={billing}
      calendarUsers={[]}
      expenses={expenses}
      kanbanHref="/dashboard/kanban?workspace=w1&project=p1"
      {...over}
    />,
  );
}

describe("ProjectQuickActions", () => {
  it("con i permessi compaiono documenti, evento e kanban del progetto", () => {
    renderActions();

    for (const name of ["Preventivo", "Fattura", "Spesa", "Evento"]) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
    expect(screen.getByRole("link", { name: /Apri in kanban/ }).getAttribute("href")).toBe(
      "/dashboard/kanban?workspace=w1&project=p1",
    );
  });

  it("senza permessi restano le azioni di tutti", () => {
    renderActions({
      canAddTask: false,
      canQuotes: false,
      canInvoices: false,
      canEvents: false,
      billing: null,
      calendarUsers: null,
      expenses: null,
      kanbanHref: null,
    });

    expect(screen.getByRole("button", { name: "Nota" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Commento" })).toBeTruthy();
    for (const name of ["Task", "Preventivo", "Fattura", "Spesa", "Evento"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByRole("link", { name: /Apri in kanban/ })).toBeNull();
  });

  it("«Allegato» apre il file picker della card Allegati", () => {
    const listener = vi.fn();
    window.addEventListener(PROJECT_ATTACHMENTS_OPEN_PICKER, listener);
    renderActions();

    fireEvent.click(screen.getByRole("button", { name: "Allegato" }));

    expect(listener).toHaveBeenCalledOnce();
    window.removeEventListener(PROJECT_ATTACHMENTS_OPEN_PICKER, listener);
  });

  it("«Task» porta il focus sul campo di aggiunta rapida", () => {
    const input = document.createElement("input");
    input.id = PROJECT_TASK_ADD_INPUT_ID;
    document.body.appendChild(input);
    renderActions();

    fireEvent.click(screen.getByRole("button", { name: "Task" }));

    expect(document.activeElement).toBe(input);
    input.remove();
  });
});
