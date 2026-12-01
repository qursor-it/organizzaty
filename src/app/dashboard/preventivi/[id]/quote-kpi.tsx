import { CalendarRange, Clock3, Layers, Wallet } from "lucide-react";
import { formatRome } from "@/lib/datetime";
import { formatEurCompact } from "@/lib/format";
import { TONE_FG_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import type { QuoteVersionListItem, QuoteWithLines } from "@/modules/quotes/quote.types";
import { MetricCard, MetricTileLink } from "../../_components/metric-card";
import { effortSummary, quoteValidity } from "./quote-metrics";

const LONG_DATE: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };

/**
 * I numeri del preventivo a colpo d'occhio: totale, giornate stimate con la
 * tariffa media che ne risulta, validità residua e ultima versione del
 * documento. Il click porta alla card che li spiega.
 */
export function QuoteKpi({
  quote,
  latestVersion,
}: {
  quote: QuoteWithLines;
  /** `undefined` per i preventivi legacy, che non hanno versioni. */
  latestVersion?: QuoteVersionListItem | null;
}) {
  const effort = effortSummary(quote.lines, quote.subtotalAmount);
  const validity = quoteValidity(quote.validUntil, quote.status);
  const withVersions = latestVersion !== undefined;

  let validityValue = "—";
  if (validity.kind === "upcoming") validityValue = `${validity.days} gg`;
  else if (validity.kind === "today") validityValue = "Oggi";
  else if (validity.kind === "overdue") validityValue = "Scaduto";

  return (
    // Due colonne già dal telefono (tile compatte), come in cliente e progetto.
    <div className={cn("grid grid-cols-2 gap-2.5 sm:gap-4", withVersions ? "lg:grid-cols-4" : "lg:grid-cols-3")}>
      <MetricTileLink href="#fasi">
        <MetricCard
          icon={Wallet}
          label="Totale"
          value={formatEurCompact(quote.totalAmount)}
          hint={`Imponibile ${formatEurCompact(quote.subtotalAmount)}`}
          compactOnMobile
          className="h-full transition-colors hover:border-foreground/30"
        />
      </MetricTileLink>
      <MetricTileLink href="#fasi">
        <MetricCard
          icon={Clock3}
          label="Giornate stimate"
          value={effort ? `${effort.days.toLocaleString("it-IT")} gg` : "—"}
          hint={
            effort ? `≈ ${formatEurCompact(effort.dailyRate)} a giornata` : "Nessuna stima sulle fasi"
          }
          compactOnMobile
          className="h-full transition-colors hover:border-foreground/30"
        />
      </MetricTileLink>
      <MetricTileLink href="#dettagli">
        <MetricCard
          icon={CalendarRange}
          label="Validità"
          value={
            <span className={cn(validity.kind === "overdue" && TONE_FG_CLASS.danger)}>
              {validityValue}
            </span>
          }
          hint={
            validity.kind === "closed"
              ? "Non più in attesa di risposta"
              : quote.validUntil
                ? `fino al ${formatRome(quote.validUntil, LONG_DATE)}`
                : "Nessuna scadenza"
          }
          compactOnMobile
          className="h-full transition-colors hover:border-foreground/30"
        />
      </MetricTileLink>
      {withVersions ? (
        <MetricTileLink href="#versioni">
          <MetricCard
            icon={Layers}
            label="Ultima versione"
            value={latestVersion ? `v${latestVersion.versionNumber}` : "—"}
            hint={
              latestVersion
                ? [
                    formatRome(latestVersion.createdAt, {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    }),
                    latestVersion.createdByName,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "Nessuna versione generata"
            }
            compactOnMobile
            className="h-full transition-colors hover:border-foreground/30"
          />
        </MetricTileLink>
      ) : null}
    </div>
  );
}
