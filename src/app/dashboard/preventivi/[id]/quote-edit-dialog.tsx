"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PenLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import type { InvoicingMode } from "@/generated/prisma/client";
import type { QuoteWithLines } from "@/modules/quotes/quote.types";
import { QuoteForm } from "../quote-form";
import { QUOTE_EDIT_OPEN } from "./quote-events";

const FORM_ID = "quote-edit-form";

/**
 * Modifica di un preventivo legacy (nato prima dell'editor) col form classico.
 * Prima era una card sempre aperta in fondo alla pagina; ora si apre dal kebab
 * o dalla card Fasi e si chiude da sé quando il salvataggio riesce.
 */
export function QuoteEditDialog({
  quote,
  clients,
  users,
  currentUserName,
  invoicingMode,
}: {
  quote: QuoteWithLines;
  clients: { id: string; name: string }[];
  users: { id: string; name: string }[];
  currentUserName: string;
  /** In modalità azienda la persona scelta è la responsabile, non l'emittente. */
  invoicingMode: InvoicingMode;
}) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<{ pending: boolean; error?: string }>({ pending: false });
  const wasPending = useRef(false);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(QUOTE_EDIT_OPEN, show);
    return () => window.removeEventListener(QUOTE_EDIT_OPEN, show);
  }, []);

  // Il submit sta nel footer fisso, fuori dal <form>: pending ed errore
  // arrivano da QuoteForm. Fine di un invio senza errore = salvato.
  const handleStatusChange = useCallback((pending: boolean, error?: string) => {
    if (wasPending.current && !pending && !error) setOpen(false);
    wasPending.current = pending;
    setStatus({ pending, error });
  }, []);

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={setOpen}
      title="Modifica preventivo"
      description="Salvando si ricalcolano i totali dalle righe."
      className="sm:max-w-4xl"
      footer={
        <ModalFormFooter
          formId={FORM_ID}
          submitLabel="Salva"
          pendingLabel="Salvataggio…"
          pending={status.pending}
          onCancel={() => setOpen(false)}
          error={status.error}
        />
      }
    >
      <QuoteForm
        mode="edit"
        quote={quote}
        clients={clients}
        users={users}
        currentUserName={currentUserName}
        invoicingMode={invoicingMode}
        // In modifica il campo parte sempre dall'aliquota del documento:
        // il default delle impostazioni serve solo ai nuovi preventivi.
        defaultTaxRate={quote.taxRate}
        formId={FORM_ID}
        hideSubmit
        onStatusChange={handleStatusChange}
      />
    </ResponsiveModal>
  );
}

/** «Modifica» nella card Fasi di un preventivo legacy: apre lo stesso dialog del kebab. */
export function QuoteEditTrigger() {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={() => window.dispatchEvent(new CustomEvent(QUOTE_EDIT_OPEN))}
    >
      <PenLine className="size-4" />
      Modifica
    </Button>
  );
}
