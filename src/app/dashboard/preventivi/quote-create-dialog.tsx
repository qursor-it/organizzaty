"use client";

import { useCallback, useState } from "react";
import { PlusCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import type { InvoicingMode } from "@/generated/prisma/client";
import { QuoteForm } from "./quote-form";

const FORM_ID = "quote-create-form";

function noop(): void {}

export function QuoteCreateDialog({
  clients,
  users,
  currentUserName,
  defaultTaxRate,
  defaultClientId,
  fixedProjectId,
  invoicingMode,
  open: openProp,
  onOpenChange,
}: {
  clients: { id: string; name: string }[];
  users: { id: string; name: string }[];
  currentUserName: string;
  defaultTaxRate: number;
  /** In modalità azienda la persona scelta è la responsabile, non l'emittente. */
  invoicingMode: InvoicingMode;
  /** Cliente già selezionato all'apertura (azione rapida della scheda cliente). */
  defaultClientId?: string;
  /** Progetto già deciso dal contesto (azione rapida della pagina progetto):
   * viaggia come hidden input, nessun picker in più. */
  fixedProjectId?: string;
  /**
   * Apertura controllata dal chiamante. Serve a chi ha già un bottone suo e
   * vuole montare il dialog solo al primo click (la scheda cliente lo carica
   * in lazy, vedi client-quick-actions.tsx): passando `open` il bottone
   * "Nuovo preventivo" di default non viene renderizzato.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [selfOpen, setSelfOpen] = useState(false);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : selfOpen;
  const setOpen = controlled ? (onOpenChange ?? noop) : setSelfOpen;
  // Il submit sta nel footer fisso, fuori dal <form>: pending ed errore
  // arrivano da QuoteForm, che altrimenti non sarebbero visibili da qui.
  const [status, setStatus] = useState<{ pending: boolean; error?: string }>({
    pending: false,
  });
  const handleStatusChange = useCallback(
    (pending: boolean, error?: string) => setStatus({ pending, error }),
    [],
  );

  return (
    <>
      {controlled ? null : (
        <Button writes onClick={() => setOpen(true)}>
          <PlusCircle className="mr-2 h-4 w-4" />
          Nuovo preventivo
        </Button>
      )}
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Nuovo preventivo"
        className="sm:max-w-2xl"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Crea preventivo"
            pendingLabel="Creazione…"
            pending={status.pending}
            onCancel={() => setOpen(false)}
            error={status.error}
          />
        }
      >
        {/* QuoteForm con createQuoteAction reindirizza al nuovo preventivo al successo */}
        <QuoteForm
          mode="create"
          clients={clients}
          users={users}
          currentUserName={currentUserName}
          defaultTaxRate={defaultTaxRate}
          defaultClientId={defaultClientId}
          fixedProjectId={fixedProjectId}
          invoicingMode={invoicingMode}
          formId={FORM_ID}
          hideSubmit
          onStatusChange={handleStatusChange}
        />
      </ResponsiveModal>
    </>
  );
}
