"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Ban, Copy, Link2, MoreHorizontal, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "../../_components/confirm-dialog";
import { archiveInvoiceAction, duplicateInvoiceAction } from "../actions";
import { LinkQuoteDialog } from "../link-quote-dialog";
import { INVOICE_EDIT_OPEN } from "./invoice-events";

/**
 * Kebab della testata fattura: modifica, collegamento a un preventivo e
 * annullamento, che prima erano bottoni sempre in vista (l'annullamento in
 * rosso). I dialog sono controllati e stanno fuori dal menu, che alla
 * selezione si smonta.
 */
export function InvoiceHeaderMenu({
  invoiceId,
  invoiceNumber,
  clientId,
  clients,
  canLinkQuote,
}: {
  invoiceId: string;
  invoiceNumber: string;
  clientId: string;
  clients: { id: string; name: string }[];
  /** La fattura non ha ancora un preventivo di origine. */
  canLinkQuote: boolean;
}) {
  const router = useRouter();
  const [linkOpen, setLinkOpen] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [pending, startTransition] = useTransition();

  function handleCancel() {
    startTransition(async () => {
      try {
        const fd = new FormData();
        fd.set("id", invoiceId);
        await archiveInvoiceAction(fd);
        toast.success("Fattura annullata");
        setConfirmCancel(false);
        router.push("/dashboard/fatture");
      } catch {
        toast.error("Annullamento non riuscito");
      }
    });
  }

  // Dalla scheda si apre subito la copia (a differenza della lista, che resta
  // dov'è e offre "Apri" nel toast): duplicare non tocca l'originale, quindi è
  // disponibile da qualunque stato.
  function handleDuplicate() {
    startTransition(async () => {
      const res = await duplicateInvoiceAction(invoiceId);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      router.push(`/dashboard/fatture/${res.id}`);
    });
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" writes variant="outline" size="icon-sm" aria-label="Altre azioni">
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => window.dispatchEvent(new CustomEvent(INVOICE_EDIT_OPEN))}>
            <Pencil className="size-3.5" />
            Modifica fattura
          </DropdownMenuItem>
          {canLinkQuote ? (
            <DropdownMenuItem onSelect={() => setLinkOpen(true)}>
              <Link2 className="size-3.5" />
              Collega preventivo
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={handleDuplicate} disabled={pending}>
            <Copy className="size-3.5" />
            Duplica
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirmCancel(true)}>
            <Ban className="size-3.5" />
            Annulla fattura
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {canLinkQuote ? (
        <LinkQuoteDialog
          invoiceId={invoiceId}
          clientId={clientId}
          clients={clients}
          open={linkOpen}
          onOpenChange={setLinkOpen}
        />
      ) : null}

      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title={`Annullare la fattura «${invoiceNumber}»?`}
        description="La fattura verrà tolta dalle liste attive. I pagamenti già registrati non vengono eliminati."
        confirmLabel="Annulla fattura"
        pendingLabel="Annullamento…"
        pending={pending}
        onConfirm={handleCancel}
      />
    </>
  );
}
