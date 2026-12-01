"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { PenLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Label } from "@/components/ui/label";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import type { InvoicingMode } from "@/generated/prisma/client";
import { issuerFieldLabel } from "@/lib/invoicing-labels";
import { updateQuoteAttributionAction } from "../actions";

const FORM_ID = "quote-attribution-form";

/**
 * Cambia emittente e creatore di un preventivo (qualunque tipo). Cambiare
 * l'emittente può cambiare regime fiscale e totali: il service li ricalcola.
 */
export function QuoteAttributionDialog({
  quoteId,
  users,
  issuedByUserId,
  createdById,
  invoicingMode,
}: {
  quoteId: string;
  users: { id: string; name: string }[];
  issuedByUserId: string;
  createdById: string | null;
  invoicingMode: InvoicingMode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [issuer, setIssuer] = useState(issuedByUserId);
  const [creator, setCreator] = useState(createdById ?? "");
  const [error, setError] = useState<string | undefined>();
  const [pending, startTransition] = useTransition();
  const options = users.map((u) => ({ value: u.id, label: u.name }));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const payload = {
      ...(issuer && issuer !== issuedByUserId ? { issuedByUserId: issuer } : {}),
      ...(creator && creator !== (createdById ?? "") ? { createdById: creator } : {}),
    };
    if (Object.keys(payload).length === 0) {
      setOpen(false);
      return;
    }
    startTransition(async () => {
      const result = await updateQuoteAttributionAction(quoteId, payload);
      if (result.error) {
        setError(result.error);
        return;
      }
      setError(undefined);
      setOpen(false);
      toast.success("Attribuzione aggiornata");
      router.refresh();
    });
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label="Modifica emittente e creatore"
        onClick={() => setOpen(true)}
      >
        <PenLine className="size-4" />
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Emittente e creatore"
        description="Cambiando l'emittente si ricalcolano regime fiscale e totali."
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Salva"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={error}
          />
        }
      >
        <form id={FORM_ID} onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="attribution-issuer">{issuerFieldLabel(invoicingMode)}</Label>
            <Combobox
              id="attribution-issuer"
              value={issuer}
              onValueChange={setIssuer}
              options={options}
              placeholder="Seleziona…"
              searchPlaceholder="Cerca utente…"
              className="w-full"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="attribution-creator">Creato da</Label>
            <Combobox
              id="attribution-creator"
              value={creator}
              onValueChange={setCreator}
              options={options}
              placeholder="Seleziona…"
              searchPlaceholder="Cerca utente…"
              className="w-full"
            />
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
