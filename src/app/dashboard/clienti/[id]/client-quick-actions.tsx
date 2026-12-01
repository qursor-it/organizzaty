"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import {
  CalendarPlus,
  FileText,
  MessageSquare,
  Paperclip,
  Plus,
  Receipt,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { InvoicingMode } from "@/generated/prisma/client";
import { CLIENT_ATTACHMENTS_OPEN_PICKER } from "./client-attachments-event";

/**
 * I quattro dialog arrivano in chunk separati, caricati al primo click.
 *
 * Importati staticamente pesavano sul primo caricamento della scheda l'intero
 * form preventivo e fattura (editor incluso), il dialog evento del calendario
 * e l'editor note — roba che la maggior parte delle visite non apre mai.
 * `ssr: false` perché sono tutti modali di sola interazione: non c'è niente da
 * renderizzare lato server prima del click. Il montaggio avviene solo dopo la
 * prima apertura (vedi `useLazyDialog` in fondo al file): `next/dynamic` scarica
 * il chunk quando il componente viene renderizzato, quindi tenerlo in pagina
 * spento annullerebbe il guadagno.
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
  () =>
    import("@/app/dashboard/preventivi/quote-create-dialog").then(
      (m) => m.QuoteCreateDialog,
    ),
  { ssr: false },
);
const InvoiceCreateDialog = dynamic(
  () =>
    import("@/app/dashboard/fatture/invoice-create-dialog").then(
      (m) => m.InvoiceCreateDialog,
    ),
  { ssr: false },
);

/** Dati che i dialog di preventivo e fattura richiedono per montare il form.
 * La pagina li carica solo se almeno uno dei due bottoni è visibile: per un
 * `member` senza economico non c'è nessuna query in più. */
export interface QuickActionsBilling {
  users: { id: string; name: string }[];
  currentUserName: string;
  defaultTaxRate: number;
  invoicingMode: InvoicingMode;
}

/**
 * Riga di azioni rapide sotto l'header: creare nota, allegato, preventivo,
 * fattura, evento o comunicazione per questo cliente senza passare dal modulo
 * relativo e riselezionarlo.
 *
 * Ogni dialog nasce col cliente già impostato (`fixedClientId`/`defaultClientId`),
 * quindi la lista clienti da passare è il solo cliente corrente.
 *
 * Su mobile la riga scorre in orizzontale e «Nuova nota» ha anche un FAB in
 * basso a destra, come in calendario e note.
 */
export function ClientQuickActions({
  clientId,
  clientName,
  manage,
  canQuotes,
  canInvoices,
  canEvents,
  canCommunications,
  billing,
  calendarUsers,
}: {
  clientId: string;
  clientName: string;
  /** Gestione cliente: senza, la card Allegati non accetta upload e il bottone
   * si limita a portare all'ancora. */
  manage: boolean;
  /** Gating economico: creare preventivi/fatture richiede il livello "manage"
   * del modulo, quindi i bottoni spariscono a chi ha la sola lettura. */
  canQuotes: boolean;
  canInvoices: boolean;
  /** Permesso di scrittura sul calendario (come la card «Prossimi eventi»). */
  canEvents: boolean;
  /** Senza il modulo comunicazioni (sessione di supporto, membri senza accesso) la sezione non c'e'. */
  canCommunications: boolean;
  /** `null` quando nessuno dei due bottoni economici è visibile. */
  billing: QuickActionsBilling | null;
  /** Partecipanti selezionabili nel dialog evento; `null` senza permesso. */
  calendarUsers: { id: string; name: string; googleCalendarEmail: string | null }[] | null;
}) {
  // Un dialog resta montato dopo la prima apertura (così la chiusura conserva
  // l'animazione e il chunk non si ricarica), ma prima di quel click non esiste
  // affatto: è il montaggio che ne scarica il codice.
  const [note, openNote] = useLazyDialog();
  const [event, openEvent] = useLazyDialog();
  const [quote, openQuote] = useLazyDialog();
  const [invoice, openInvoice] = useLazyDialog();

  const clients = [{ id: clientId, name: clientName }];

  // Il file picker della card Allegati si comanda con un CustomEvent (la card
  // è un server component in streaming, vedi client-attachments-event.ts). Il
  // dispatch deve restare dentro il click: l'input file accetta il .click()
  // solo finché vale l'attivazione utente.
  function openAttachmentPicker() {
    window.dispatchEvent(new CustomEvent(CLIENT_ATTACHMENTS_OPEN_PICKER));
  }

  // «Comunicazione» non apre un dialog: il composer è già in pagina, basta
  // portarcisi. Il focus non sposta la vista (preventScroll) per non entrare
  // in conflitto con lo scroll morbido appena avviato; se la card sta ancora
  // caricando resta comunque lo scroll all'ancora.
  function focusCommunications() {
    document
      .getElementById("comunicazioni")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
    const field = document.getElementById("comm-kind");
    if (field instanceof HTMLElement) field.focus({ preventScroll: true });
  }

  return (
    <>
      {/* Sotto `md` la riga scorre invece di andare a capo: le azioni restano
          su una linea sola sopra i KPI, come nel mockup. */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible md:pb-0">
        <Button type="button" size="sm" className="shrink-0" onClick={openNote}>
          <Plus className="size-4" />
          Nuova nota
        </Button>

        {manage ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={openAttachmentPicker}
          >
            <Paperclip className="size-4" />
            Carica allegato
          </Button>
        ) : (
          <Button asChild variant="outline" size="sm" className="shrink-0">
            <a href="#allegati">
              <Paperclip className="size-4" />
              Carica allegato
            </a>
          </Button>
        )}

        {canQuotes && billing ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={openQuote}
          >
            <FileText className="size-4" />
            Preventivo
          </Button>
        ) : null}

        {canInvoices && billing ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={openInvoice}
          >
            <Receipt className="size-4" />
            Fattura
          </Button>
        ) : null}

        {canEvents && calendarUsers ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={openEvent}
          >
            <CalendarPlus className="size-4" />
            Evento
          </Button>
        ) : null}

        {canCommunications ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={focusCommunications}
          >
            <MessageSquare className="size-4" />
            Comunicazione
          </Button>
        ) : null}
      </div>

      {/* FAB mobile: la prima azione della riga, sempre a portata di pollice. */}
      <button
        type="button"
        onClick={openNote}
        aria-label="Nuova nota"
        className="fixed right-4 bottom-5 z-10 flex size-13 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg md:hidden"
      >
        <Plus className="size-6" />
      </button>

      {note.mounted ? (
        <NoteCreateDialog
          open={note.open}
          onOpenChange={note.onOpenChange}
          clients={clients}
          fixedClientId={clientId}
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
