import { Building2, CalendarRange, FileText, FolderKanban, Receipt, UserRound } from "lucide-react";
import { formatRome } from "@/lib/datetime";
import { StatusBadge, statusOptions } from "@/lib/status-badge";
import type { InvoiceWithLines } from "@/modules/invoices/invoice.types";
import { INVOICE_TRANSITIONS } from "@/modules/invoices/invoice.service";
import { EntityHeader, EntityMetaItem } from "../../_components/entity-header";
import { StatusAutoSelect } from "../../_components/status-auto-select";
import { EVENT_TINT_CLASS, eventTone } from "../../calendario/event-tone";
import { changeInvoiceStatusAction } from "../actions";
import { InvoiceHeaderMenu } from "./invoice-header-menu";

/** «5 set», con l'anno solo se non è quello corrente. */
function shortDate(date: Date): string {
  const sameYear =
    formatRome(date, { year: "numeric" }) === formatRome(new Date(), { year: "numeric" });
  return formatRome(date, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

/**
 * Testata della scheda fattura: il titolo del preventivo di origine sopra il
 * numero, poi cliente, progetto, preventivo, date ed emittente. A destra lo stato (le sole transizioni ammesse) e il kebab.
 */
export function InvoiceHeader({
  invoice,
  manage,
  clientName,
  clients,
  project,
  quote,
  issuerName,
}: {
  invoice: InvoiceWithLines;
  manage: boolean;
  /** `null` se l'utente non legge i clienti: niente link a una pagina chiusa. */
  clientName: string | null;
  clients: { id: string; name: string }[];
  project: { id: string; name: string } | null;
  quote: { id: string; number: string; title: string | null } | null;
  issuerName: string | null;
}) {
  const dates = [
    invoice.issueDate ? `emessa ${shortDate(invoice.issueDate)}` : null,
    invoice.dueDate ? `scade ${shortDate(invoice.dueDate)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <EntityHeader
      icon={Receipt}
      tintClassName={EVENT_TINT_CLASS[eventTone(invoice.clientId)]}
      eyebrow={quote?.title ? <span className="min-w-0 truncate">{quote.title}</span> : undefined}
      title={invoice.number}
      meta={
        <>
          {clientName ? (
            <EntityMetaItem icon={Building2} href={`/dashboard/clienti/${invoice.clientId}`}>
              {clientName}
            </EntityMetaItem>
          ) : null}
          {project ? (
            <EntityMetaItem icon={FolderKanban} href={`/dashboard/progetti/${project.id}`}>
              {project.name}
            </EntityMetaItem>
          ) : null}
          {quote ? (
            <EntityMetaItem icon={FileText} href={`/dashboard/preventivi/${quote.id}`} mono>
              {quote.number}
            </EntityMetaItem>
          ) : null}
          {/* La pastiglia della scadenza sta nel pannello dell'incasso, non qui:
              la stessa informazione una volta sola. */}
          {dates ? <EntityMetaItem icon={CalendarRange}>{dates}</EntityMetaItem> : null}
          {issuerName ? <EntityMetaItem icon={UserRound}>{issuerName}</EntityMetaItem> : null}
        </>
      }
      actions={
        manage ? (
          <>
            <StatusAutoSelect
              id={invoice.id}
              status={invoice.status}
              options={statusOptions("invoice").filter(
                (o) =>
                  o.value === invoice.status ||
                  INVOICE_TRANSITIONS[invoice.status].includes(o.value as typeof invoice.status),
              )}
              action={changeInvoiceStatusAction}
              successMessage="Stato fattura aggiornato"
              triggerClassName="h-8 w-auto"
              ariaLabel="Stato fattura"
            />
            <InvoiceHeaderMenu
              invoiceId={invoice.id}
              invoiceNumber={invoice.number}
              clientId={invoice.clientId}
              clients={clients}
              canLinkQuote={!invoice.quoteId}
            />
          </>
        ) : (
          <StatusBadge kind="invoice" value={invoice.status} />
        )
      }
    />
  );
}
