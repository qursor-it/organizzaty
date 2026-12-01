import Link from "next/link";
import { Info, StickyNote } from "lucide-react";
import type { InvoicingMode } from "@/generated/prisma/client";
import { formatRome } from "@/lib/datetime";
import { issuerTaxRegimeLabel } from "@/lib/fiscal/types";
import { htmlToPlainText } from "@/lib/pdf/html-to-text";
import { issuerFieldLabel } from "@/lib/invoicing-labels";
import type { InvoiceWithLines } from "@/modules/invoices/invoice.types";
import { InfoRow, SectionCard } from "../../_components/section-card";
import { InvoiceEditTrigger } from "./invoice-edit-dialog";

const LONG_DATE: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };

const internalLink = "hover:underline underline-offset-2";

/** Card «Dettagli» del rail: i dati del documento in righe etichetta/valore. */
export function InvoiceDetailsCard({
  invoice,
  manage,
  clientName,
  project,
  quote,
  issuerName,
  invoicingMode,
}: {
  invoice: InvoiceWithLines;
  manage: boolean;
  clientName: string | null;
  project: { id: string; name: string } | null;
  quote: { id: string; number: string } | null;
  issuerName: string | null;
  invoicingMode: InvoicingMode;
}) {
  return (
    <SectionCard
      id="dettagli"
      title="Dettagli"
      icon={Info}
      action={manage ? <InvoiceEditTrigger iconOnly /> : null}
    >
      <div className="divide-y">
        <InfoRow
          label="Cliente"
          value={
            clientName ? (
              <Link href={`/dashboard/clienti/${invoice.clientId}`} className={internalLink}>
                {clientName}
              </Link>
            ) : null
          }
        />
        <InfoRow
          label="Progetto"
          value={
            project ? (
              <Link href={`/dashboard/progetti/${project.id}`} className={internalLink}>
                {project.name}
              </Link>
            ) : null
          }
        />
        <InfoRow
          label="Preventivo"
          value={
            quote ? (
              <Link href={`/dashboard/preventivi/${quote.id}`} className={internalLink}>
                {quote.number}
              </Link>
            ) : null
          }
          mono
        />
        <InfoRow label={issuerFieldLabel(invoicingMode)} value={issuerName} />
        <InfoRow label="Regime" value={issuerTaxRegimeLabel(invoice.issuerTaxRegime)} />
        <InfoRow
          label="Emessa il"
          value={invoice.issueDate ? formatRome(invoice.issueDate, LONG_DATE) : null}
          tabular
        />
        <InfoRow
          label="Scadenza"
          value={invoice.dueDate ? formatRome(invoice.dueDate, LONG_DATE) : null}
          tabular
        />
        <InfoRow label="Valuta" value={invoice.currency} />
      </div>
    </SectionCard>
  );
}

/**
 * Card «Note»: le note della fattura in sola lettura (IBAN, accordi presi).
 * Si scrivono nel dialog di modifica, dove l'editor è collaborativo.
 */
export function InvoiceNotesCard({ notes }: { notes: string | null }) {
  const text = htmlToPlainText(notes).trim();
  if (!text) return null;
  return (
    <SectionCard id="note" title="Note" icon={StickyNote}>
      <p className="text-sm whitespace-pre-line">{text}</p>
    </SectionCard>
  );
}
