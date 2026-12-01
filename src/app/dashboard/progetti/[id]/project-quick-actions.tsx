"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  CalendarPlus,
  FileText,
  KanbanSquare,
  MessageSquare,
  Paperclip,
  Plus,
  Receipt,
  StickyNote,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { QuickActionsBilling } from "../../clienti/[id]/client-quick-actions";
import { PROJECT_ATTACHMENTS_OPEN_PICKER, PROJECT_TASK_ADD_INPUT_ID } from "./project-events";

/**
 * Dialog in chunk separati, caricati al primo click (stesso motivo della
 * scheda cliente, v. client-quick-actions.tsx): la maggior parte delle visite
 * non ne apre nessuno.
 */
const NoteCreateDialog = dynamic(
  () => import("@/app/dashboard/note/note-create-dialog").then((m) => m.NoteCreateDialog),
  { ssr: false },
);
const EventDialog = dynamic(
  () => import("@/app/dashboard/calendario/event-dialog").then((m) => m.EventDialog),
  { ssr: false },
);
const QuoteCreateDialog = dynamic(
  () => import("@/app/dashboard/preventivi/quote-create-dialog").then((m) => m.QuoteCreateDialog),
  { ssr: false },
);
const InvoiceCreateDialog = dynamic(
  () => import("@/app/dashboard/fatture/invoice-create-dialog").then((m) => m.InvoiceCreateDialog),
  { ssr: false },
);
const ExpenseCreateDialog = dynamic(
  () => import("@/app/dashboard/spese/expense-create-dialog").then((m) => m.ExpenseCreateDialog),
  { ssr: false },
);

/** Dati del dialog spese; la pagina li carica solo a chi può registrarle. */
export interface QuickActionsExpenses {
  categories: { id: string; name: string; color: string | null; isActive: boolean }[];
  accounts: { id: string; name: string }[];
  suppliers: string[];
  defaultDate: string;
}

/** Scroll morbido alla card e focus sul campo, senza un secondo salto. */
function scrollAndFocus(sectionId: string, field: HTMLElement | null) {
  document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
  field?.focus({ preventScroll: true });
}

/**
 * Riga di azioni rapide della pagina progetto: tutto ciò che si crea per un
 * progetto nasce qui già collegato a progetto e cliente, senza passare dal
 * modulo e riselezionarli. Ogni bottone segue il permesso del proprio modulo.
 *
 * «Task» e «Commento» non aprono dialog: i campi sono già in pagina, basta
 * portarcisi. «Allegato» apre il file picker della card Allegati. Su mobile
 * la riga scorre in orizzontale e «Nuovo task» ha anche un FAB.
 */
export function ProjectQuickActions({
  projectId,
  clientId,
  clientName,
  canAddTask,
  canUpload,
  canQuotes,
  canInvoices,
  canEvents,
  billing,
  calendarUsers,
  expenses,
  kanbanHref,
}: {
  projectId: string;
  clientId: string;
  clientName: string;
  canAddTask: boolean;
  /** Scrittura sugli allegati: senza, il bottone porta alla card e basta. */
  canUpload: boolean;
  canQuotes: boolean;
  canInvoices: boolean;
  canEvents: boolean;
  /** `null` quando nessuno dei due bottoni economici è visibile. */
  billing: QuickActionsBilling | null;
  /** Partecipanti selezionabili nel dialog evento; `null` senza permesso. */
  calendarUsers: { id: string; name: string; googleCalendarEmail: string | null }[] | null;
  /** `null` senza permesso di registrare spese. */
  expenses: QuickActionsExpenses | null;
  /** Board del progetto filtrata sul progetto; `null` se non c'è una board di team. */
  kanbanHref: string | null;
}) {
  const [note, openNote] = useLazyDialog();
  const [event, openEvent] = useLazyDialog();
  const [quote, openQuote] = useLazyDialog();
  const [invoice, openInvoice] = useLazyDialog();
  const [expense, openExpense] = useLazyDialog();

  const clients = [{ id: clientId, name: clientName }];

  function focusTaskAdd() {
    scrollAndFocus("task", document.getElementById(PROJECT_TASK_ADD_INPUT_ID));
  }

  // Il composer dei commenti è un editor: textarea o contenteditable.
  function focusComment() {
    scrollAndFocus(
      "commenti",
      document.querySelector<HTMLElement>(
        '#commenti textarea, #commenti [contenteditable="true"]',
      ),
    );
  }

  // Il dispatch deve restare dentro il click: l'input file accetta il
  // .click() solo finché vale l'attivazione utente.
  function openAttachmentPicker() {
    window.dispatchEvent(new CustomEvent(PROJECT_ATTACHMENTS_OPEN_PICKER));
  }

  const secondary = { type: "button" as const, variant: "outline" as const, size: "sm" as const, className: "shrink-0" };

  return (
    <>
      <div className="flex items-center gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible md:pb-0">
        {canAddTask ? (
          <Button type="button" size="sm" className="shrink-0" onClick={focusTaskAdd}>
            <Plus className="size-4" />
            Task
          </Button>
        ) : null}
        <Button {...secondary} onClick={openNote}>
          <StickyNote className="size-4" />
          Nota
        </Button>
        {canUpload ? (
          <Button {...secondary} onClick={openAttachmentPicker}>
            <Paperclip className="size-4" />
            Allegato
          </Button>
        ) : null}
        <Button {...secondary} onClick={focusComment}>
          <MessageSquare className="size-4" />
          Commento
        </Button>
        {canEvents && calendarUsers ? (
          <Button {...secondary} onClick={openEvent}>
            <CalendarPlus className="size-4" />
            Evento
          </Button>
        ) : null}
        {canQuotes && billing ? (
          <Button {...secondary} onClick={openQuote}>
            <FileText className="size-4" />
            Preventivo
          </Button>
        ) : null}
        {canInvoices && billing ? (
          <Button {...secondary} onClick={openInvoice}>
            <Receipt className="size-4" />
            Fattura
          </Button>
        ) : null}
        {expenses ? (
          <Button {...secondary} onClick={openExpense}>
            <Wallet className="size-4" />
            Spesa
          </Button>
        ) : null}
        {kanbanHref ? (
          <Button asChild variant="ghost" size="sm" className="shrink-0 md:ml-auto">
            <Link href={kanbanHref}>
              <KanbanSquare className="size-4" />
              Apri in kanban
            </Link>
          </Button>
        ) : null}
      </div>

      {canAddTask ? (
        <button
          type="button"
          onClick={focusTaskAdd}
          aria-label="Nuovo task"
          className="fixed right-4 bottom-5 z-10 flex size-13 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg md:hidden"
        >
          <Plus className="size-6" />
        </button>
      ) : null}

      {note.mounted ? (
        <NoteCreateDialog
          open={note.open}
          onOpenChange={note.onOpenChange}
          clients={clients}
          fixedClientId={clientId}
          fixedProjectId={projectId}
        />
      ) : null}

      {canEvents && calendarUsers && event.mounted ? (
        <EventDialog
          open={event.open}
          onOpenChange={event.onOpenChange}
          clients={clients}
          users={calendarUsers}
          mode={{ kind: "create" }}
          fixedClientId={clientId}
          fixedProjectId={projectId}
        />
      ) : null}

      {canQuotes && billing && quote.mounted ? (
        <QuoteCreateDialog
          open={quote.open}
          onOpenChange={quote.onOpenChange}
          clients={clients}
          users={billing.users}
          currentUserName={billing.currentUserName}
          defaultTaxRate={billing.defaultTaxRate}
          invoicingMode={billing.invoicingMode}
          defaultClientId={clientId}
          fixedProjectId={projectId}
        />
      ) : null}

      {canInvoices && billing && invoice.mounted ? (
        <InvoiceCreateDialog
          open={invoice.open}
          onOpenChange={invoice.onOpenChange}
          clients={clients}
          users={billing.users}
          currentUserName={billing.currentUserName}
          defaultTaxRate={billing.defaultTaxRate}
          invoicingMode={billing.invoicingMode}
          defaultClientId={clientId}
          fixedProjectId={projectId}
        />
      ) : null}

      {expenses && expense.mounted ? (
        <ExpenseCreateDialog
          open={expense.open}
          onOpenChange={expense.onOpenChange}
          categories={expenses.categories}
          accounts={expenses.accounts}
          suppliers={expenses.suppliers}
          defaultDate={expenses.defaultDate}
          fixedClientId={clientId}
          fixedProjectId={projectId}
        />
      ) : null}
    </>
  );
}

interface LazyDialogState {
  /** Il dialog è già stato aperto almeno una volta: da lì in poi resta in pagina. */
  mounted: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Stato «monta al primo click, poi apri e chiudi normalmente» di un dialog lazy. */
function useLazyDialog(): [LazyDialogState, () => void] {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  return [
    { mounted, open, onOpenChange: setOpen },
    () => {
      setMounted(true);
      setOpen(true);
    },
  ];
}
