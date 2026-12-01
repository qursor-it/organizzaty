"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, Download, FilePlus2, PenLine, Receipt, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createInvoiceFromQuoteAction } from "../../fatture/actions";
import { ToastForm } from "../../_components/toast-form";
import { changeQuoteStatusAction, generateQuotePdfAction } from "../actions";
import type { QuoteNextStep } from "./quote-metrics";
import { GenerateVersionButton } from "./version-actions";

const secondary = {
  variant: "outline" as const,
  size: "sm" as const,
  className: "shrink-0",
};

/**
 * Azioni rapide della scheda preventivo, sulla riga sotto la testata come in
 * cliente e progetto. Il primo bottone, pieno, è il prossimo passo dello stato
 * corrente (inviato → accettato → fattura); gli altri lavorano sul documento.
 */
export function QuoteQuickActions({
  quoteId,
  manage,
  legacy,
  nextStep,
  latestPdf,
  legacyPdfAvailable,
}: {
  quoteId: string;
  manage: boolean;
  legacy: boolean;
  nextStep: QuoteNextStep;
  /** PDF dell'ultima versione generata, se c'è (preventivi con editor). */
  latestPdf: { versionNumber: number; href: string } | null;
  /** Il preventivo legacy ha già un PDF da scaricare. */
  legacyPdfAvailable: boolean;
}) {
  const download = legacy
    ? legacyPdfAvailable
      ? { label: "Scarica PDF", href: `/api/v1/quotes/${quoteId}/pdf` }
      : null
    : latestPdf
      ? { label: `PDF v${latestPdf.versionNumber}`, href: latestPdf.href }
      : null;

  if (!manage && !download) return null;

  return (
    <div className="flex items-center gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible md:pb-0">
      {manage && nextStep ? <NextStepButton quoteId={quoteId} step={nextStep} /> : null}
      {manage && !legacy ? (
        <>
          <Button asChild {...secondary}>
            <Link href={`/dashboard/preventivi/${quoteId}/editor`}>
              <PenLine className="size-4" />
              Apri editor
            </Link>
          </Button>
          <GenerateVersionButton quoteId={quoteId} size="sm" />
        </>
      ) : null}
      {manage && legacy ? (
        <ToastForm action={generateQuotePdfAction} success="PDF generato">
          <input type="hidden" name="id" value={quoteId} />
          <Button type="submit" {...secondary}>
            <FilePlus2 className="size-4" />
            Genera PDF
          </Button>
        </ToastForm>
      ) : null}
      {download ? (
        <Button asChild {...secondary}>
          <a href={download.href}>
            <Download className="size-4" />
            {download.label}
          </a>
        </Button>
      ) : null}
    </div>
  );
}

function NextStepButton({ quoteId, step }: { quoteId: string; step: NonNullable<QuoteNextStep> }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  if (step.kind === "create-invoice") {
    // Form nativo: l'azione crea la fattura e porta alla sua pagina.
    return (
      <form action={createInvoiceFromQuoteAction} className="shrink-0">
        <input type="hidden" name="quoteId" value={quoteId} />
        <Button type="submit" size="sm">
          <Receipt className="size-4" />
          Crea fattura
        </Button>
      </form>
    );
  }

  if (step.kind === "open-invoice") {
    return (
      <Button asChild size="sm" className="shrink-0">
        <Link href={`/dashboard/fatture/${step.invoiceId}`}>
          <Receipt className="size-4" />
          Apri fattura
        </Link>
      </Button>
    );
  }

  const Icon = step.status === "sent" ? Send : CheckCircle2;
  return (
    <Button
      type="button"
      size="sm"
      className="shrink-0"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          try {
            const fd = new FormData();
            fd.set("id", quoteId);
            fd.set("status", step.status);
            await changeQuoteStatusAction(fd);
            router.refresh();
            toast.success("Stato preventivo aggiornato");
          } catch {
            toast.error("Impossibile aggiornare lo stato");
          }
        })
      }
    >
      <Icon className="size-4" />
      {step.label}
    </Button>
  );
}
