import Link from "next/link";
import type { ReactNode } from "react";
import { Wallet } from "lucide-react";
import type { CurrentUser } from "@/lib/auth";
import { formatRome } from "@/lib/datetime";
import { formatEur } from "@/lib/format";
import { StatusBadge } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import { listExpenses } from "@/modules/expenses/expense.service";
import type { InvoiceListItem } from "@/modules/invoices/invoice.types";
import { listQuotes } from "@/modules/quotes/quote.service";
import type { QuoteListItem } from "@/modules/quotes/quote.types";
import { SectionCard } from "../../_components/section-card";
import { invoiceTotals } from "./project-metrics";

/** Righe per blocco: oltre resta il «+N», le liste complete stanno nei moduli. */
const MAX_ROWS = 4;

/**
 * Card «Economico» del rail: fatturato e incassato rispetto al budget, poi
 * preventivi, fatture e spese collegati al progetto. Ogni blocco segue il
 * permesso del proprio modulo e sparisce senza (niente zeri inventati); la
 * card non esiste se l'utente non ne vede nessuno.
 *
 * Il preventivo di riferimento compare fra i preventivi anche se non porta il
 * `projectId` (è collegato dal progetto, non dal preventivo).
 */
export async function ProjectEconomicsCard({
  actor,
  projectId,
  budgetAmount,
  invoices,
  canQuotes,
  canExpenses,
  referenceQuote,
}: {
  actor: CurrentUser;
  projectId: string;
  budgetAmount: number | null;
  /** Già caricate dalla pagina per il KPI; null senza lettura delle fatture. */
  invoices: InvoiceListItem[] | null;
  canQuotes: boolean;
  canExpenses: boolean;
  referenceQuote: QuoteListItem | null;
}) {
  const [quotesRes, expensesRes] = await Promise.all([
    canQuotes
      ? listQuotes(actor, { projectId, pageSize: 20 }).catch(() => null)
      : Promise.resolve(null),
    canExpenses
      ? listExpenses(actor, { projectId, pageSize: 100 }).catch(() => null)
      : Promise.resolve(null),
  ]);
  if (!quotesRes && !invoices && !expensesRes) return null;

  const extraReference =
    quotesRes && referenceQuote && !quotesRes.items.some((q) => q.id === referenceQuote.id)
      ? referenceQuote
      : null;
  const quotes = quotesRes ? [...(extraReference ? [extraReference] : []), ...quotesRes.items] : null;
  const quotesCount = (quotesRes?.total ?? 0) + (extraReference ? 1 : 0);
  const totals = invoices ? invoiceTotals(invoices) : null;
  const expensesTotal = expensesRes?.items.reduce((s, e) => s + e.amount, 0) ?? 0;

  return (
    <SectionCard id="economico" title="Economico" icon={Wallet} contentClassName="space-y-4">
      {totals ? <BudgetBar budget={budgetAmount} {...totals} /> : null}

      {quotes ? (
        <Block title="Preventivi" count={quotesCount} empty="Nessun preventivo collegato.">
          {quotes.slice(0, MAX_ROWS).map((q) => (
            <DocRow
              key={q.id}
              href={`/dashboard/preventivi/${q.id}`}
              code={q.number}
              label={q.title ?? "Senza titolo"}
              amount={q.totalAmount}
              status={<StatusBadge kind="quote" value={q.status} />}
              meta={q.id === referenceQuote?.id ? "preventivo di riferimento" : null}
            />
          ))}
        </Block>
      ) : null}

      {invoices ? (
        <Block title="Fatture" count={invoices.length} empty="Nessuna fattura collegata.">
          {invoices.slice(0, MAX_ROWS).map((i) => (
            <DocRow
              key={i.id}
              href={`/dashboard/fatture/${i.id}`}
              code={i.number}
              amount={i.totalAmount}
              status={<StatusBadge kind="invoice" value={i.status} />}
              meta={[
                i.paidAmount > 0 && i.paidAmount < i.totalAmount
                  ? `incassati ${formatEur(i.paidAmount)}`
                  : null,
                i.dueDate ? `scad. ${formatRome(i.dueDate, { day: "2-digit", month: "2-digit" })}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          ))}
        </Block>
      ) : null}

      {expensesRes ? (
        <Block
          title="Spese"
          count={expensesRes.total}
          extra={expensesRes.total > 0 ? formatEur(expensesTotal) : null}
          empty="Nessuna spesa collegata."
        >
          {expensesRes.items.slice(0, 3).map((e) => (
            <DocRow
              key={e.id}
              code={formatRome(e.expenseDate, { day: "2-digit", month: "2-digit" })}
              label={e.description}
              amount={e.amount}
            />
          ))}
        </Block>
      ) : null}
    </SectionCard>
  );
}

/**
 * Fatturato e incassato sul budget. Senza budget restano i due numeri: una
 * barra senza un totale di riferimento non direbbe niente.
 */
function BudgetBar({
  budget,
  invoiced,
  collected,
}: {
  budget: number | null;
  invoiced: number;
  collected: number;
}) {
  const scale = budget && budget > 0 ? Math.max(budget, invoiced) : null;
  const pct = (n: number) => (scale ? `${Math.min(100, (n / scale) * 100)}%` : "0%");
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium tabular-nums">{formatEur(invoiced)} fatturati</span>
        {budget ? (
          <span
            className={cn(
              "text-xs tabular-nums text-muted-foreground",
              invoiced > budget && "text-rose-700 dark:text-rose-300",
            )}
          >
            su {formatEur(budget)} di budget
          </span>
        ) : null}
      </div>
      {scale ? (
        <div className="relative h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="absolute inset-y-0 left-0 rounded-full bg-emerald-500/35" style={{ width: pct(invoiced) }} />
          <div className="absolute inset-y-0 left-0 rounded-full bg-emerald-500" style={{ width: pct(collected) }} />
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground tabular-nums">Incassati {formatEur(collected)}</p>
    </div>
  );
}

function Block({
  title,
  count,
  extra,
  empty,
  children,
}: {
  title: string;
  count: number;
  extra?: ReactNode;
  empty: string;
  children: ReactNode;
}) {
  const rest = count - MAX_ROWS;
  return (
    <section className="space-y-1.5">
      <h3 className="flex items-baseline justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <span>
          {title} <span className="tabular-nums">· {count}</span>
        </span>
        {extra ? <span className="normal-case tracking-normal tabular-nums">{extra}</span> : null}
      </h3>
      {count === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="-mx-2">{children}</div>
      )}
      {rest > 0 ? <p className="text-xs text-muted-foreground tabular-nums">+{rest} altri</p> : null}
    </section>
  );
}

/**
 * Riga di un documento su due livelli: codice, titolo e importo sopra; stato e
 * dettagli sotto. Nel rail da 340px una riga sola troncava il titolo a poche
 * lettere per far posto a importo e badge.
 */
function DocRow({
  href,
  code,
  label,
  amount,
  status,
  meta,
}: {
  href?: string;
  code: string;
  label?: string;
  amount: number;
  status?: ReactNode;
  meta?: string | null;
}) {
  const inner = (
    <>
      <span className="flex items-baseline gap-2">
        <span className="shrink-0 font-mono text-xs text-muted-foreground">{code}</span>
        <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
        <span className="shrink-0 text-sm font-medium tabular-nums">{formatEur(amount)}</span>
      </span>
      {status || meta ? (
        <span className="mt-1 flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
          {status}
          {meta ? <span className="truncate">{meta}</span> : null}
        </span>
      ) : null}
    </>
  );
  const className = "block rounded-lg px-2 py-1.5";
  return href ? (
    <Link href={href} className={cn(className, "transition-colors hover:bg-muted/50")}>
      {inner}
    </Link>
  ) : (
    <div className={className}>{inner}</div>
  );
}
