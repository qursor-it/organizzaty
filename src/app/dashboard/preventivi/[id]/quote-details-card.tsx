import Link from "next/link";
import { Info } from "lucide-react";
import type { InvoicingMode } from "@/generated/prisma/client";
import { formatRome } from "@/lib/datetime";
import { issuerTaxRegimeLabel } from "@/lib/fiscal/types";
import { issuerFieldLabel } from "@/lib/invoicing-labels";
import type { QuoteWithLines } from "@/modules/quotes/quote.types";
import { InfoRow, SectionCard } from "../../_components/section-card";
import { QuoteAttributionDialog } from "./quote-attribution-dialog";

const LONG_DATE: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };

const internalLink = "hover:underline underline-offset-2";

/** Card «Dettagli» del rail: i dati del documento in righe etichetta/valore. */
export function QuoteDetailsCard({
  quote,
  clientName,
  project,
  issuerName,
  creatorName,
  invoicingMode,
  attribution,
}: {
  quote: QuoteWithLines;
  clientName: string | null;
  project: { id: string; name: string } | null;
  issuerName: string | null;
  creatorName: string | null;
  invoicingMode: InvoicingMode;
  /** Presente solo per chi può gestire i preventivi: abilita il cambio di emittente/creatore. */
  attribution: {
    users: { id: string; name: string }[];
    issuedByUserId: string;
    createdById: string | null;
  } | null;
}) {
  return (
    <SectionCard
      id="dettagli"
      title="Dettagli"
      icon={Info}
      action={
        attribution ? (
          <QuoteAttributionDialog
            quoteId={quote.id}
            users={attribution.users}
            issuedByUserId={attribution.issuedByUserId}
            createdById={attribution.createdById}
            invoicingMode={invoicingMode}
          />
        ) : undefined
      }
    >
      <div className="divide-y">
        <InfoRow
          label="Cliente"
          value={
            clientName ? (
              <Link href={`/dashboard/clienti/${quote.clientId}`} className={internalLink}>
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
        <InfoRow label={issuerFieldLabel(invoicingMode)} value={issuerName} />
        <InfoRow label="Creato da" value={creatorName} />
        <InfoRow label="Regime" value={issuerTaxRegimeLabel(quote.issuerTaxRegime)} />
        <InfoRow
          label="Emesso il"
          value={quote.issueDate ? formatRome(quote.issueDate, LONG_DATE) : null}
          tabular
        />
        <InfoRow
          label="Valido fino"
          value={quote.validUntil ? formatRome(quote.validUntil, LONG_DATE) : null}
          tabular
        />
        {quote.acceptedAt ? (
          <InfoRow label="Accettato il" value={formatRome(quote.acceptedAt, LONG_DATE)} tabular />
        ) : null}
        <InfoRow label="Valuta" value={quote.currency} />
      </div>
    </SectionCard>
  );
}
