"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowDownLeft, ArrowUpRight, Search, Wallet, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatEurShort } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { StatusBadge, TONE_FG_CLASS, SOFT_TONE_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import { ConfirmDeleteButton } from "../_components/confirm-delete-button";
import { deleteMovementAction } from "./actions";
import { formatRome } from "@/lib/datetime";

/** Serializzazione dell'estratto conto lato API (date come stringhe ISO). */
export interface StatementPayload {
  account: {
    id: string;
    name: string;
    type: string;
    balance: number;
    initialBalance: number;
    isActive: boolean;
    ownerUserId: string | null;
    notes: string | null;
  };
  totals: { income: number; expense: number };
  monthly: { month: string; income: number; expense: number; balance: number }[];
  movements: {
    items: {
      id: string;
      fromAccountId: string | null;
      toAccountId: string | null;
      amount: number;
      movementDate: string;
      reason: string | null;
      notes: string | null;
      paymentId: string | null;
      expenseId: string | null;
      /** Fattura collegata (diretta o via pagamento), per il link al documento. */
      invoice: { id: string; number: string } | null;
      /** Nome del cliente controparte, al posto del generico "Esterno". */
      clientName: string | null;
    }[];
    total: number;
    page: number;
    pageSize: number;
  };
}

const MESI = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];

const chartConfig = {
  income: { label: "Entrate", color: "var(--chart-2)" },
  expense: { label: "Uscite", color: "var(--chart-5)" },
  balance: { label: "Saldo", color: "var(--chart-1)" },
} satisfies ChartConfig;

function movementSource(m: { paymentId: string | null; expenseId: string | null }): string {
  if (m.paymentId) return "Pagamento";
  if (m.expenseId) return "Spesa";
  return "Manuale";
}

function StatTile({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: typeof Wallet;
  label: string;
  value: string;
  tone?: "positive" | "negative";
}) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5 shrink-0" />
        <span className="truncate">{label}</span>
      </div>
      <p
        className={cn(
          "mt-1 truncate text-lg font-semibold tabular-nums",
          tone === "positive" && TONE_FG_CLASS.success,
          tone === "negative" && "text-destructive",
        )}
      >
        {value}
      </p>
    </div>
  );
}

/**
 * Estratto conto di un singolo conto: intestazione con saldo, totali,
 * andamento a dodici mesi ed elenco movimenti ricercabile.
 *
 * I dati arrivano dalla rotta `statement` lato client invece che dal render
 * della pagina: la pagina Conti mostra molti conti e caricarli tutti in
 * anticipo significherebbe pagare per ogni conto un costo che serve solo a
 * quello che si apre davvero.
 */
export function AccountStatementDialog({
  accountId,
  accountNames,
  open,
  onOpenChange,
}: {
  accountId: string | null;
  /** Nomi dei conti, per rendere leggibile la colonna "Da → A". */
  accountNames: Record<string, string>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [data, setData] = useState<StatementPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const richiestaRef = useRef(0);

  // La ricerca ricarica anche totali e grafico: senza pausa di digitazione
  // sarebbe una query (e un grafico che salta) per ogni tasto.
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 350);
    return () => clearTimeout(t);
  }, [search]);

  // Riparte pulito ad ogni conto aperto.
  useEffect(() => {
    if (!open) return;
    setSearch("");
    setDebounced("");
    setData(null);
  }, [open, accountId]);

  const carica = useCallback(async () => {
    if (!accountId) return;
    const richiesta = ++richiestaRef.current;
    setLoading(true);
    try {
      const qs = debounced ? `?search=${encodeURIComponent(debounced)}` : "";
      const res = await fetch(
        `/api/v1/money/accounts/${encodeURIComponent(accountId)}/statement${qs}`,
        { headers: { accept: "application/json" } },
      );
      if (!res.ok) return;
      const body = (await res.json()) as { data: StatementPayload };
      // Risposta di una ricerca ormai superata: scartata, altrimenti
      // sovrascriverebbe quella dell'ultima digitazione.
      if (richiesta === richiestaRef.current) setData(body.data);
    } catch {
      // Rete giù: resta l'ultimo estratto mostrato, senza schermate d'errore.
    } finally {
      if (richiesta === richiestaRef.current) setLoading(false);
    }
  }, [accountId, debounced]);

  useEffect(() => {
    if (open) void carica();
  }, [open, carica]);

  const grafico = useMemo(
    () =>
      (data?.monthly ?? []).map((m) => {
        const d = new Date(m.month);
        return {
          label: `${MESI[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`,
          income: m.income,
          expense: m.expense,
          balance: m.balance,
        };
      }),
    [data],
  );
  const graficoVuoto = grafico.every((m) => m.income === 0 && m.expense === 0);
  const netto = data ? data.totals.income - data.totals.expense : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(64rem,95vw)]"
      >
        {/* Intestazione */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b px-5 py-4">
          <div className="min-w-0 space-y-1">
            <DialogTitle className="truncate text-lg font-semibold">
              {data?.account.name ?? "Estratto conto"}
            </DialogTitle>
            <DialogDescription className="sr-only">
              Movimenti e andamento del conto
            </DialogDescription>
            <div className="flex flex-wrap items-center gap-1.5">
              {data ? <StatusBadge kind="moneyAccount" value={data.account.type} /> : null}
              {data && !data.account.isActive ? (
                <Badge variant="outline">Inattivo</Badge>
              ) : null}
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => onOpenChange(false)}
            aria-label="Chiudi"
          >
            <X className="size-4" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {/* Numeri chiave */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile
              icon={Wallet}
              label="Saldo attuale"
              value={data ? formatMoney(data.account.balance) : "—"}
              tone={data && data.account.balance < 0 ? "negative" : "positive"}
            />
            <StatTile
              icon={ArrowDownLeft}
              label="Entrate"
              value={data ? formatMoney(data.totals.income) : "—"}
              tone="positive"
            />
            <StatTile
              icon={ArrowUpRight}
              label="Uscite"
              value={data ? formatMoney(data.totals.expense) : "—"}
              tone="negative"
            />
            <StatTile
              icon={Wallet}
              label="Netto"
              value={data ? formatMoney(netto) : "—"}
              tone={netto < 0 ? "negative" : "positive"}
            />
          </div>

          {/* Andamento */}
          <div className="rounded-xl border bg-card p-4">
            <div className="mb-3">
              <p className="text-sm font-medium">Ultimi 12 mesi</p>
              <p className="text-xs text-muted-foreground">
                Entrate e uscite per mese, con il saldo progressivo del conto.
              </p>
            </div>
            {data === null ? (
              <div className="h-56 animate-pulse rounded-lg bg-muted/40" />
            ) : graficoVuoto ? (
              <p className="py-14 text-center text-sm text-muted-foreground">
                {debounced
                  ? "Nessun movimento corrisponde alla ricerca in questi 12 mesi."
                  : "Nessun movimento negli ultimi 12 mesi."}
              </p>
            ) : (
              <ChartContainer config={chartConfig} className="h-56 w-full sm:h-64">
                <ComposedChart data={grafico} margin={{ left: 0, right: 8 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis
                    dataKey="label"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    fontSize={11}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={58}
                    fontSize={11}
                    tickFormatter={formatEurShort}
                  />
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        formatter={(value, name) => (
                          <span className="flex w-full justify-between gap-3">
                            <span className="text-muted-foreground">
                              {chartConfig[name as keyof typeof chartConfig]?.label ?? name}
                            </span>
                            <span className="font-mono font-medium tabular-nums">
                              {formatMoney(Number(value))}
                            </span>
                          </span>
                        )}
                      />
                    }
                  />
                  <ChartLegend content={<ChartLegendContent />} />
                  <Bar dataKey="income" fill="var(--color-income)" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="expense" fill="var(--color-expense)" radius={[3, 3, 0, 0]} />
                  <Line
                    dataKey="balance"
                    type="monotone"
                    stroke="var(--color-balance)"
                    strokeWidth={2}
                    dot={false}
                  />
                </ComposedChart>
              </ChartContainer>
            )}
          </div>

          {/* Movimenti */}
          <div className="rounded-xl border bg-card">
            <div className="flex flex-col gap-2 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm font-medium">
                Movimenti
                {data ? (
                  <span className="ml-1.5 text-muted-foreground">({data.movements.total})</span>
                ) : null}
              </p>
              <div className="relative sm:w-72">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cerca in causale e note…"
                  aria-label="Cerca nei movimenti di questo conto"
                  className="h-9 pl-8"
                />
              </div>
            </div>

            {data === null ? (
              <div className="space-y-2 p-4">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-12 animate-pulse rounded-lg bg-muted/40" />
                ))}
              </div>
            ) : data.movements.items.length === 0 ? (
              <p className="p-8 text-center text-sm text-muted-foreground">
                {debounced ? "Nessun movimento trovato." : "Nessun movimento su questo conto."}
              </p>
            ) : (
              <ul className={cn("divide-y", loading && "opacity-60")}>
                {data.movements.items.map((m) => {
                  const uscita = m.fromAccountId === accountId;
                  // Lato senza conto: se il movimento nasce da una fattura o
                  // da un pagamento, la controparte ha un nome — meglio di
                  // "Esterno". Un id presente ma assente da `accountNames`
                  // (solo conti aziendali) è un conto personale.
                  const controparte = uscita
                    ? m.toAccountId
                      ? (accountNames[m.toAccountId] ?? "Conto personale")
                      : (m.clientName ?? "Esterno")
                    : m.fromAccountId
                      ? (accountNames[m.fromAccountId] ?? "Conto personale")
                      : (m.clientName ?? "Esterno");
                  return (
                    <li key={m.id} className="flex items-center gap-3 px-4 py-3">
                      <span
                        className={cn(
                          "flex size-8 shrink-0 items-center justify-center rounded-full",
                          uscita
                            ? "bg-destructive/10 text-destructive"
                            : SOFT_TONE_CLASS.success,
                        )}
                        aria-hidden
                      >
                        {uscita ? (
                          <ArrowUpRight className="size-4" />
                        ) : (
                          <ArrowDownLeft className="size-4" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">
                          {m.reason ?? (uscita ? `Verso ${controparte}` : `Da ${controparte}`)}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {formatRome(new Date(m.movementDate), {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          })}
                          {" · "}
                          {uscita ? `verso ${controparte}` : `da ${controparte}`}
                          {" · "}
                          {movementSource(m)}
                          {m.invoice ? (
                            <>
                              {" · "}
                              <Link
                                href={`/dashboard/fatture/${m.invoice.id}`}
                                className="font-medium text-foreground underline-offset-2 hover:underline"
                              >
                                Fattura {m.invoice.number}
                              </Link>
                            </>
                          ) : null}
                        </p>
                      </div>
                      <span
                        className={cn(
                          "shrink-0 text-sm font-semibold tabular-nums",
                          uscita
                            ? "text-destructive"
                            : TONE_FG_CLASS.success,
                        )}
                      >
                        {uscita ? "−" : "+"}
                        {formatMoney(m.amount)}
                      </span>
                      <ConfirmDeleteButton
                        id={m.id}
                        action={deleteMovementAction}
                        title={`Eliminare il movimento di ${formatMoney(m.amount)}?`}
                        description="Il saldo dei conti coinvolti verrà ricalcolato di conseguenza, escludendo questo movimento."
                        success="Movimento eliminato"
                        iconOnly
                        onSuccess={carica}
                      />
                    </li>
                  );
                })}
              </ul>
            )}

            {data && data.movements.total > data.movements.items.length ? (
              <p className="border-t px-4 py-3 text-center text-xs text-muted-foreground">
                Mostrati i {data.movements.items.length} movimenti più recenti su{" "}
                {data.movements.total}. Affina la ricerca per restringere l&apos;elenco.
              </p>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
