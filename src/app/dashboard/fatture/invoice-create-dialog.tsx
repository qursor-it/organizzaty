"use client";

import { useState } from "react";
import { PlusCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { InvoicingMode } from "@/generated/prisma/client";
import { AcceptedQuotesTable } from "./accepted-quotes-table";
import { createInvoiceFromQuoteAction } from "./actions";
import { InvoiceForm } from "./invoice-form";

function noop(): void {}

export function InvoiceCreateDialog({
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
  /** Cliente già selezionato all'apertura — vale sia per la fattura vuota sia
   * per il filtro della tab «Da preventivo» (azione rapida della scheda cliente). */
  defaultClientId?: string;
  /** Progetto deciso dal contesto (azione rapida della pagina progetto): vale
   * solo per la tab «Fattura vuota», come hidden input. */
  fixedProjectId?: string;
  /**
   * Apertura controllata dal chiamante. Serve a chi ha già un bottone suo e
   * vuole montare il dialog solo al primo click (la scheda cliente lo carica
   * in lazy, vedi client-quick-actions.tsx): passando `open` il bottone
   * "Nuova fattura" di default non viene renderizzato.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [selfOpen, setSelfOpen] = useState(false);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : selfOpen;
  const setOpen = controlled ? (onOpenChange ?? noop) : setSelfOpen;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {controlled ? null : (
        <DialogTrigger asChild>
          <Button>
            <PlusCircle className="mr-2 h-4 w-4" />
            Nuova fattura
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="flex h-[90dvh] max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] flex-col gap-5 p-8 sm:h-[80dvh] sm:max-h-[80dvh] sm:w-[70vw] sm:max-w-[76rem]">
        <DialogHeader className="shrink-0">
          <DialogTitle>Nuova fattura</DialogTitle>
        </DialogHeader>
        <Tabs defaultValue="blank" className="min-h-0 flex-1 gap-5">
          <TabsList className="shrink-0">
            <TabsTrigger value="blank">Fattura vuota</TabsTrigger>
            <TabsTrigger value="quote">Da preventivo</TabsTrigger>
          </TabsList>
          <TabsContent value="blank" className="min-h-0 overflow-y-auto">
            {/* InvoiceForm with createInvoiceAction redirects to the new invoice on success */}
            <InvoiceForm
              mode="create"
              clients={clients}
              users={users}
              currentUserName={currentUserName}
              defaultTaxRate={defaultTaxRate}
              defaultClientId={defaultClientId}
              fixedProjectId={fixedProjectId}
              invoicingMode={invoicingMode}
            />
          </TabsContent>
          <TabsContent value="quote" className="min-h-0 overflow-hidden">
            <AcceptedQuotesTable
              clients={clients}
              initialClientId={defaultClientId}
              renderRowAction={(q) => (
                <form action={createInvoiceFromQuoteAction}>
                  <input type="hidden" name="quoteId" value={q.id} />
                  <Button type="submit" size="sm">
                    Crea fattura
                  </Button>
                </form>
              )}
            />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
