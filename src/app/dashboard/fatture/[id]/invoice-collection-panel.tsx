import { Card, CardContent } from "@/components/ui/card";
import { formatRome } from "@/lib/datetime";
import { deadlineChip } from "@/lib/deadline";
import { formatEur } from "@/lib/format";
import { TONE_DOT_CLASS, TONE_FG_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import type { InvoiceWithLines } from "@/modules/invoices/invoice.types";
import { DeadlineChip } from "../../_components/deadline-chip";
import { MarkPaidDialog } from "../mark-paid-dialog";
import { InvoicePaymentDialog } from "./invoice-payment-dialog";
import {
  collectionHeadline,
  INVOICE_DUE_COPY,
  invoiceCollectActions,
  invoiceDue,
  type InvoiceCollection,
} from "./invoice-metrics";

const LONG_DATE: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };

const HEADLINE_LABEL = {
  open: "Da incassare",
  settled: "Incassata",
  "marked-paid": "Pagata",
} as const;

/**
 * Pannello dell'incasso: la domanda a cui la scheda fattura risponde per
 * prima — quanto manca, entro quando, e il comando per registrarlo. Prende il
 * posto dei KPI: su una fattura i numeri che contano sono questi.
 */
export function InvoiceCollectionPanel({
  invoice,
  collection,
  nextExpected,
  payments,
}: {
  invoice: InvoiceWithLines;
  collection: InvoiceCollection;
  /** Primo incasso atteso e quanti sono in tutto, se ce n'è almeno uno. */
  nextExpected: { date: Date | null; count: number } | null;
  /** Comandi d'incasso: solo per chi gestisce fatture e incassi. */
  payments: { accounts: { id: string; name: string }[]; defaultDate: string } | null;
}) {
  const due = deadlineChip(invoiceDue(invoice.dueDate, invoice.status), INVOICE_DUE_COPY);
  const headline = collectionHeadline(invoice.status, collection);
  const { canRegister, canMarkPaid } = invoiceCollectActions(invoice.status, collection);

  return (
    <Card className="py-0">
      <CardContent className="grid gap-6 px-6 py-6 md:grid-cols-[minmax(0,1fr)_280px]">
        <div className="space-y-4">
          <div className="space-y-1">
            <p className="text-sm text-muted-foreground">{HEADLINE_LABEL[headline.kind]}</p>
            <p
              className={cn(
                "text-3xl font-medium leading-none tracking-tight tabular-nums",
                headline.kind === "open" && TONE_FG_CLASS.warning,
                headline.kind === "settled" && TONE_FG_CLASS.success,
              )}
            >
              {formatEur(headline.amount)}
            </p>
            <p className="text-sm text-muted-foreground tabular-nums">
              {headline.kind === "open"
                ? `di ${formatEur(collection.total)} · ${Math.round(collection.receivedPercent)}% già incassato`
                : headline.kind === "settled"
                  ? "Incassata per intero"
                  : `Segnata pagata · incassi registrati ${formatEur(headline.received)}`}
            </p>
          </div>
          <div
            className="flex h-2.5 overflow-hidden rounded-full bg-muted"
            role="img"
            aria-label={`Incassato ${formatEur(collection.received)} su ${formatEur(collection.total)}`}
          >
            <span className={cn("h-full", TONE_DOT_CLASS.success)} style={{ width: `${collection.receivedPercent}%` }} />
            <span
              className={cn("h-full opacity-40", TONE_DOT_CLASS.info)}
              style={{ width: `${collection.expectedPercent}%` }}
            />
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm tabular-nums">
            <span className="flex items-center gap-2">
              <span className={cn("size-2 rounded-full", TONE_DOT_CLASS.success)} aria-hidden />
              Incassato <span className="font-medium">{formatEur(collection.received)}</span>
            </span>
            {collection.expected > 0 ? (
              <span className="flex items-center gap-2">
                <span className={cn("size-2 rounded-full opacity-40", TONE_DOT_CLASS.info)} aria-hidden />
                Atteso <span className="font-medium">{formatEur(collection.expected)}</span>
                {nextExpected?.date ? (
                  <span className="text-muted-foreground">
                    {nextExpected.count > 1 ? "dal" : "il"}{" "}
                    {formatRome(nextExpected.date, { day: "numeric", month: "short" })}
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col justify-between gap-4 md:border-l md:pl-6">
          <div className="space-y-1">
            <p className="text-sm text-muted-foreground">Scadenza</p>
            <p className="text-lg font-medium tabular-nums">
              {invoice.dueDate ? formatRome(invoice.dueDate, LONG_DATE) : "Nessuna scadenza"}
            </p>
            {due ? <DeadlineChip {...due} /> : null}
          </div>
          {payments && canRegister ? (
            <div className="grid gap-2">
              {canMarkPaid ? (
                <MarkPaidDialog
                  invoiceId={invoice.id}
                  invoiceNumber={invoice.number}
                  totalAmount={invoice.totalAmount}
                  marcaDaBolloAmount={invoice.marcaDaBolloApplied ? invoice.marcaDaBolloAmount : 0}
                  accounts={payments.accounts}
                />
              ) : null}
              <InvoicePaymentDialog
                invoiceId={invoice.id}
                invoiceNumber={invoice.number}
                residual={collection.residual}
                accounts={payments.accounts}
                defaultDate={payments.defaultDate}
                marcaDaBolloAmount={invoice.marcaDaBolloApplied ? invoice.marcaDaBolloAmount : 0}
                variant={canMarkPaid ? "outline" : "default"}
              />
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
