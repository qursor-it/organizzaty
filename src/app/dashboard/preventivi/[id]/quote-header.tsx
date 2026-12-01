import { Building2, CalendarRange, FileText, FolderKanban, UserRound } from "lucide-react";
import { deadlineChip } from "@/lib/deadline";
import { formatRome } from "@/lib/datetime";
import { StatusBadge, statusOptions } from "@/lib/status-badge";
import type { QuoteWithLines } from "@/modules/quotes/quote.types";
import { QUOTE_TRANSITIONS } from "@/modules/quotes/quote.service";
import { DeadlineChip } from "../../_components/deadline-chip";
import { EntityHeader, EntityMetaItem } from "../../_components/entity-header";
import { StatusAutoSelect } from "../../_components/status-auto-select";
import { EVENT_TINT_CLASS, eventTone } from "../../calendario/event-tone";
import { changeQuoteStatusAction } from "../actions";
import { QuoteHeaderMenu } from "./quote-header-menu";
import { QUOTE_VALIDITY_COPY, quoteValidity } from "./quote-metrics";

/** «12 set», con l'anno solo se non è quello corrente. */
function shortDate(date: Date): string {
  const sameYear =
    formatRome(date, { year: "numeric" }) === formatRome(new Date(), { year: "numeric" });
  return formatRome(date, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

/**
 * Testata della scheda preventivo: numero e sottotitolo sopra, titolo del
 * documento, poi la riga meta con cliente, progetto, date, validità ed
 * emittente. A destra lo stato (le sole transizioni ammesse) e il kebab.
 */
export function QuoteHeader({
  quote,
  manage,
  legacy,
  clientName,
  project,
  issuerName,
}: {
  quote: QuoteWithLines;
  manage: boolean;
  legacy: boolean;
  /** `null` se l'utente non legge i clienti: niente link a una pagina chiusa. */
  clientName: string | null;
  project: { id: string; name: string } | null;
  issuerName: string | null;
}) {
  const validity = deadlineChip(quoteValidity(quote.validUntil, quote.status), QUOTE_VALIDITY_COPY);
  const dates =
    quote.issueDate || quote.validUntil
      ? `${quote.issueDate ? shortDate(quote.issueDate) : "…"} → ${
          quote.validUntil ? shortDate(quote.validUntil) : "…"
        }`
      : null;

  return (
    <EntityHeader
      icon={FileText}
      tintClassName={EVENT_TINT_CLASS[eventTone(quote.clientId)]}
      eyebrow={
        <>
          <span className="font-mono text-xs">{quote.number}</span>
          {quote.subtitle ? (
            <>
              <span aria-hidden>·</span>
              <span className="min-w-0 truncate">{quote.subtitle}</span>
            </>
          ) : null}
        </>
      }
      title={quote.title || quote.number}
      meta={
        <>
          {clientName ? (
            <EntityMetaItem icon={Building2} href={`/dashboard/clienti/${quote.clientId}`}>
              {clientName}
            </EntityMetaItem>
          ) : null}
          {project ? (
            <EntityMetaItem icon={FolderKanban} href={`/dashboard/progetti/${project.id}`}>
              {project.name}
            </EntityMetaItem>
          ) : null}
          {dates ? <EntityMetaItem icon={CalendarRange}>{dates}</EntityMetaItem> : null}
          {validity ? <DeadlineChip {...validity} /> : null}
          {issuerName ? <EntityMetaItem icon={UserRound}>{issuerName}</EntityMetaItem> : null}
        </>
      }
      actions={
        manage ? (
          <>
            <StatusAutoSelect
              id={quote.id}
              status={quote.status}
              options={statusOptions("quote").filter(
                (o) =>
                  o.value === quote.status ||
                  QUOTE_TRANSITIONS[quote.status].includes(o.value as typeof quote.status),
              )}
              action={changeQuoteStatusAction}
              successMessage="Stato preventivo aggiornato"
              triggerClassName="h-8 w-auto"
              ariaLabel="Stato preventivo"
            />
            <QuoteHeaderMenu quoteId={quote.id} quoteNumber={quote.number} legacy={legacy} />
          </>
        ) : (
          <StatusBadge kind="quote" value={quote.status} />
        )
      }
    />
  );
}
