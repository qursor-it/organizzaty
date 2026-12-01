import type { ReactNode } from "react";
import Link from "next/link";
import { Banknote, FileText, Receipt } from "lucide-react";
import type { CurrentUser } from "@/lib/auth";
import { formatRome } from "@/lib/datetime";
import { formatEur } from "@/lib/format";
import { StatusBadge, statusLabel, TONE_DOT_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import type { InvoiceListItem, PaginatedInvoices } from "@/modules/invoices/invoice.types";
import { canManagePayments } from "@/modules/payments/payment.permissions";
import { listPayments } from "@/modules/payments/payment.service";
import type { PaymentData } from "@/modules/payments/payment.types";
import type { PaginatedQuotes, QuoteListItem } from "@/modules/quotes/quote.types";
import { SectionCard, SectionLink } from "../../_components/section-card";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

/** Righe mostrate in card: oltre si va alla lista modulo filtrata sul cliente. */
const MAX_ROWS = 5;

/** «PRE-2025-014» → «PRE-014»: in una riga stretta l'anno è solo rumore. */
function shortDocNumber(number: string): string {
  const parts = number.split("-");
  if (parts.length < 3 || !/^\d{4}$/.test(parts[1])) return number;
  return `${parts[0]}-${parts[parts.length - 1]}`;
}

/** Data breve "30/09" per le scadenze in riga. */
function shortDate(date: Date): string {
  return formatRome(new Date(date), { day: "2-digit", month: "2-digit" });
}

/**
 * Riga di un documento commerciale: codice monospaziato a sinistra, contenuto
 * al centro, stato a destra. Le card di preventivi, fatture e incassi usano
 * tutte questa stessa griglia per restare allineate fra loro.
 */
function DocRow({
  href,
  code,
  status,
  wrap = false,
  children,
}: {
  href?: string;
  code: string;
  status: ReactNode;
  /**
   * Righe senza testo comprimibile: la fattura ha solo importi e date, che si
   * leggono per intero o non si leggono. Su schermo stretto il badge scende su
   * una riga propria (allineato a destra) invece di schiacciare gli importi, e
   * lo fa da sé — `basis-32` sul contenuto è la larghezza sotto la quale il
   * flex va a capo, quindi «Pagata» resta in linea e «Parzialmente pagata» no.
   * Le altre righe hanno un titolo che tronca e restano su una linea sola.
   */
  wrap?: boolean;
  children: ReactNode;
}) {
  const inner = (
    <>
      <span className="w-14 shrink-0 font-mono text-xs text-muted-foreground">
        {code}
      </span>
      <div className={cn("min-w-0 flex-1", wrap && "basis-32")}>{children}</div>
      <div className={cn("shrink-0", wrap && "ml-auto")}>{status}</div>
    </>
  );
  const className = cn(
    "flex items-center gap-3 px-2 py-2",
    wrap && "flex-wrap gap-y-1.5",
  );
  return href ? (
    <Link
      href={href}
      className={cn(className, "rounded-lg transition-colors hover:bg-muted/50")}
    >
      {inner}
    </Link>
  ) : (
    <div className={className}>{inner}</div>
  );
}

function QuoteRow({ quote }: { quote: QuoteListItem }) {
  return (
    <DocRow
      href={`/dashboard/preventivi/${quote.id}`}
      code={shortDocNumber(quote.number)}
      status={<StatusBadge kind="quote" value={quote.status} />}
    >
      <div className="flex items-baseline gap-3">
        <span className="min-w-0 flex-1 truncate text-sm">
          {quote.title ?? "Senza titolo"}
        </span>
        <span className="shrink-0 text-sm font-medium tabular-nums">
          {formatEur(quote.totalAmount)}
        </span>
      </div>
    </DocRow>
  );
}

function InvoiceRow({ invoice }: { invoice: InvoiceListItem }) {
  // Barra di avanzamento solo per gli incassi parziali: a zero non dice nulla,
  // a saldo lo dice già il badge "Pagata".
  const partial =
    invoice.paidAmount > 0 && invoice.paidAmount < invoice.totalAmount;
  const percent =
    invoice.totalAmount > 0
      ? Math.round((invoice.paidAmount / invoice.totalAmount) * 100)
      : 0;

  return (
    <DocRow
      href={`/dashboard/fatture/${invoice.id}`}
      code={shortDocNumber(invoice.number)}
      status={<StatusBadge kind="invoice" value={invoice.status} />}
      wrap
    >
      {/* `whitespace-nowrap` su ogni pezzo: sono importi e date, spezzarli a
          metà («· scad.» su una riga e «17/09» sulla successiva) li rende
          illeggibili. A mancare lo spazio va a capo l'intero pezzo. */}
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="whitespace-nowrap text-sm font-medium tabular-nums">
          {formatEur(partial ? invoice.paidAmount : invoice.totalAmount)}
        </span>
        {partial ? (
          <span className="whitespace-nowrap text-sm text-muted-foreground tabular-nums">
            / {formatEur(invoice.totalAmount)}
          </span>
        ) : null}
        {invoice.dueDate ? (
          <span className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
            · scad. {shortDate(invoice.dueDate)}
          </span>
        ) : null}
      </div>
      {partial ? (
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label={`Incassato il ${percent}%`}
          className="mt-1 h-1 rounded-full bg-muted"
        >
          <div
            className={cn("h-1 rounded-full", TONE_DOT_CLASS.success)}
            style={{ width: `${percent}%` }}
          />
        </div>
      ) : null}
    </DocRow>
  );
}

function PaymentRow({ payment }: { payment: PaymentData }) {
  const date = payment.paymentDate ?? payment.expectedDate;
  return (
    <DocRow
      code={date ? shortDate(date) : "—"}
      status={<StatusBadge kind="payment" value={payment.status} />}
    >
      <div className="flex items-baseline gap-3">
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {statusLabel("paymentMethod", payment.method)}
        </span>
        <span className="shrink-0 text-sm font-medium tabular-nums">
          {formatEur(payment.amount)}
        </span>
      </div>
    </DocRow>
  );
}

/**
 * Preventivi e fatture del cliente, affiancate. Ogni card compare solo se la
 * lista è arrivata: la pagina passa `null` quando l'utente non ha il permesso
 * di lettura del modulo, quindi il gating economico resta quello di prima.
 */
export function ClientCommercialCards({
  clientId,
  quotes,
  invoices,
}: {
  clientId: string;
  quotes: PaginatedQuotes | null;
  invoices: PaginatedInvoices | null;
}) {
  if (!quotes && !invoices) return null;

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {quotes ? (
        <SectionCard
          id="preventivi"
          title="Preventivi"
          icon={FileText}
          count={quotes.total}
          action={
            <SectionLink
              href={`/dashboard/preventivi?clientId=${clientId}`}
              label="Tutti"
            />
          }
        >
          {quotes.items.length === 0 ? (
            <EmptyState
              title="Nessun preventivo"
              hint="I preventivi creati per questo cliente compaiono qui."
            />
          ) : (
            <div className="-mx-2 divide-y">
              {quotes.items.slice(0, MAX_ROWS).map((q) => (
                <QuoteRow key={q.id} quote={q} />
              ))}
            </div>
          )}
        </SectionCard>
      ) : null}

      {invoices ? (
        <SectionCard
          id="fatture"
          title="Fatture"
          icon={Receipt}
          count={invoices.total}
          action={
            <SectionLink
              href={`/dashboard/fatture?clientId=${clientId}`}
              label="Tutte"
            />
          }
        >
          {invoices.items.length === 0 ? (
            <EmptyState
              title="Nessuna fattura"
              hint="Le fatture emesse a questo cliente compaiono qui."
            />
          ) : (
            <div className="-mx-2 divide-y">
              {invoices.items.slice(0, MAX_ROWS).map((inv) => (
                <InvoiceRow key={inv.id} invoice={inv} />
              ))}
            </div>
          )}
        </SectionCard>
      ) : null}
    </div>
  );
}

/** Card «Incassi»: query propria, indipendente da preventivi e fatture. */
export async function ClientPaymentsCard({
  actor,
  clientId,
}: {
  actor: CurrentUser;
  clientId: string;
}) {
  const payments = await listPayments(actor, { clientId, pageSize: 50 }).catch(
    () => null,
  );
  if (!payments) return null;

  return (
    <SectionCard
      id="incassi"
      title="Incassi"
      icon={Banknote}
      count={payments.total}
      action={
        // La lista incassi è riservata a chi può gestirli: a chi ha la sola
        // lettura il link porterebbe a un "Accesso negato".
        canManagePayments(actor) ? (
          <SectionLink
            href={`/dashboard/pagamenti?clientId=${clientId}`}
            label="Tutti"
          />
        ) : undefined
      }
    >
      {payments.items.length === 0 ? (
        <EmptyState
          title="Nessun incasso"
          hint="Ogni incasso registrato genera anche un movimento in entrata."
        />
      ) : (
        <div className="-mx-2 divide-y">
          {payments.items.slice(0, MAX_ROWS).map((p) => (
            <PaymentRow key={p.id} payment={p} />
          ))}
        </div>
      )}
    </SectionCard>
  );
}
