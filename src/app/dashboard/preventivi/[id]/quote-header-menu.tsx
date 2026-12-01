"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Archive, Copy, MoreHorizontal, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "../../_components/confirm-dialog";
import { archiveQuoteAction, duplicateQuoteAction } from "../actions";
import { QUOTE_EDIT_OPEN } from "./quote-events";

/**
 * Kebab della testata preventivo. «Archivia» esce dalla barra delle azioni,
 * dove era un bottone rosso sempre in vista: il dialog è controllato e sta
 * fuori dal menu, che alla selezione si smonta (come nel kebab del progetto).
 * «Duplica» naviga subito alla copia: consentita anche su un preventivo
 * accettato, perché non lo tocca (v. duplicateQuote).
 */
export function QuoteHeaderMenu({
  quoteId,
  quoteNumber,
  legacy,
}: {
  quoteId: string;
  quoteNumber: string;
  /** Solo i preventivi legacy si modificano col form classico; gli altri dall'editor. */
  legacy: boolean;
}) {
  const router = useRouter();
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [pending, startTransition] = useTransition();

  function handleArchive() {
    startTransition(async () => {
      try {
        const fd = new FormData();
        fd.set("id", quoteId);
        await archiveQuoteAction(fd);
        toast.success("Preventivo archiviato");
        setConfirmArchive(false);
        router.push("/dashboard/preventivi");
      } catch {
        toast.error("Archiviazione non riuscita");
      }
    });
  }

  function handleDuplicate() {
    startTransition(async () => {
      const res = await duplicateQuoteAction(quoteId);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      router.push(`/dashboard/preventivi/${res.id}`);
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
          {legacy ? (
            <>
              <DropdownMenuItem
                onSelect={() => window.dispatchEvent(new CustomEvent(QUOTE_EDIT_OPEN))}
              >
                <Pencil className="size-3.5" />
                Modifica preventivo
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuItem onSelect={handleDuplicate} disabled={pending}>
            <Copy className="size-3.5" />
            Duplica
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirmArchive(true)}>
            <Archive className="size-3.5" />
            Archivia
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmDialog
        open={confirmArchive}
        onOpenChange={setConfirmArchive}
        title={`Archiviare il preventivo «${quoteNumber}»?`}
        description="Il preventivo verrà archiviato e tolto dalle liste attive. I dati restano nel database."
        confirmLabel="Archivia"
        pendingLabel="Archiviazione…"
        pending={pending}
        onConfirm={handleArchive}
      />
    </>
  );
}
