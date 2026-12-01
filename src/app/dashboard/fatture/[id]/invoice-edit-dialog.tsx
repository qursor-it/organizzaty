"use client";

import { useEffect, useState } from "react";
import { PenLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { InvoicingMode } from "@/generated/prisma/client";
import type { InvoiceWithLines } from "@/modules/invoices/invoice.types";
import { InvoiceForm } from "../invoice-form";
import { INVOICE_EDIT_OPEN } from "./invoice-events";

/**
 * Modifica della fattura: prima era una card sempre aperta in fondo alla
 * pagina, ora un dialog della stessa misura di «Nuova fattura» che si apre dal
 * kebab o dalle card e si chiude da sé quando il salvataggio riesce.
 */
export function InvoiceEditDialog({
  invoice,
  clients,
  users,
  currentUserName,
  invoicingMode,
}: {
  invoice: InvoiceWithLines;
  clients: { id: string; name: string }[];
  users: { id: string; name: string }[];
  currentUserName: string;
  /** In modalità azienda la persona scelta è la responsabile, non l'emittente. */
  invoicingMode: InvoicingMode;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(INVOICE_EDIT_OPEN, show);
    return () => window.removeEventListener(INVOICE_EDIT_OPEN, show);
  }, []);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex h-[90dvh] max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] flex-col gap-5 p-8 sm:h-[80dvh] sm:max-h-[80dvh] sm:w-[70vw] sm:max-w-[76rem]">
        <DialogHeader className="shrink-0">
          <DialogTitle>Modifica fattura {invoice.number}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <InvoiceForm
            mode="edit"
            invoice={invoice}
            clients={clients}
            users={users}
            currentUserName={currentUserName}
            invoicingMode={invoicingMode}
            // In modifica il campo parte sempre dall'aliquota del documento:
            // il default delle impostazioni serve solo alle nuove fatture.
            defaultTaxRate={invoice.taxRate}
            onSaved={() => setOpen(false)}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** «Modifica» nelle card della scheda: apre lo stesso dialog del kebab. */
export function InvoiceEditTrigger({ iconOnly = false }: { iconOnly?: boolean }) {
  const open = () => window.dispatchEvent(new CustomEvent(INVOICE_EDIT_OPEN));
  return iconOnly ? (
    <Button type="button" variant="ghost" size="icon-sm" aria-label="Modifica fattura" onClick={open}>
      <PenLine className="size-4" />
    </Button>
  ) : (
    <Button type="button" variant="ghost" size="sm" onClick={open}>
      <PenLine className="size-4" />
      Modifica
    </Button>
  );
}
