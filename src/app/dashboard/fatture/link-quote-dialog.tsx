"use client";

import { useEffect, useState } from "react";
import { Link2 } from "lucide-react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useActionToast } from "../_components/use-action-toast";
import { AcceptedQuotesTable, type AcceptedQuoteOption } from "./accepted-quotes-table";
import { linkQuoteToInvoiceAction, type LinkQuoteState } from "./actions";

const initialState: LinkQuoteState = {};

function LinkRowForm({
  invoiceId,
  quote,
  onLinked,
}: {
  invoiceId: string;
  quote: AcceptedQuoteOption;
  onLinked: () => void;
}) {
  const [state, formAction, pending] = useFormAction(
    linkQuoteToInvoiceAction,
    initialState,
  );
  useActionToast(state);

  useEffect(() => {
    if (state.success) onLinked();
  }, [state.success, onLinked]);

  return (
    <form action={formAction}>
      <input type="hidden" name="quoteId" value={quote.id} />
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Collego…" : "Collega"}
      </Button>
    </form>
  );
}

function noop(): void {}

export function LinkQuoteDialog({
  invoiceId,
  clientId,
  clients,
  open: openProp,
  onOpenChange,
}: {
  invoiceId: string;
  clientId: string;
  clients: { id: string; name: string }[];
  /**
   * Apertura controllata dal chiamante (il kebab della scheda fattura, che si
   * smonta alla selezione): passando `open` il bottone di default non c'è.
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
        <Button writes type="button" variant="outline" onClick={() => setOpen(true)}>
          <Link2 className="mr-2 h-4 w-4" />
          Collega preventivo
        </Button>
      )}
      {/* La larghezza al 70% del viewport vale solo da tablet in su: su
          telefono lascerebbe una tabella dentro ~270px, quindi lì resta la
          larghezza piena di default del dialog. */}
      <DialogContent className="flex h-[70dvh] max-h-[70dvh] flex-col sm:w-[70vw] sm:max-w-[70vw]">
        <DialogHeader className="shrink-0">
          <DialogTitle>Collega preventivo</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1">
          <AcceptedQuotesTable
            clients={clients}
            initialClientId={clientId}
            renderRowAction={(q) => (
              <LinkRowForm
                invoiceId={invoiceId}
                quote={q}
                onLinked={() => setOpen(false)}
              />
            )}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
