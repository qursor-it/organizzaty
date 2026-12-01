import { redirect } from "next/navigation";
import { ArrowDownRight, ArrowUpRight, TrendingDown, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getCurrentUser } from "@/lib/auth";
import { formatEur } from "@/lib/format";
import { getForecast } from "@/modules/forecast/forecast.service";
import { canReadForecast } from "@/modules/forecast/forecast.permissions";
import { ForecastCharts } from "./forecast-charts";
import type { ForecastMonth } from "@/modules/forecast/forecast.types";
import { TONE_FG_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/app/dashboard/_components/page-header";

const MONTH_NAMES = [
  "gen",
  "feb",
  "mar",
  "apr",
  "mag",
  "giu",
  "lug",
  "ago",
  "set",
  "ott",
  "nov",
  "dic",
];

function fmtMonth(key: string): string {
  const [y, m] = key.split("-");
  return `${MONTH_NAMES[Number(m) - 1]} ${y}`;
}

function IndicatorCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "default",
}: {
  label: string;
  value: string;
  hint?: string;
  icon: typeof Wallet;
  tone?: "default" | "destructive";
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
        <Icon className={`h-4 w-4 ${tone === "destructive" ? "text-destructive" : "text-muted-foreground"}`} />
      </CardHeader>
      <CardContent>
        <div className={`text-2xl font-bold ${tone === "destructive" ? "text-destructive" : ""}`}>
          {value}
        </div>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

/** Riepilogo indicatori sopra grafico/tabella: risposta rapida senza leggere tutta la proiezione mensile. */
function ForecastIndicators({ months }: { months: ForecastMonth[] }) {
  const totalInflows = months.reduce((s, m) => s + m.inflows, 0);
  const totalOutflows = months.reduce((s, m) => s + m.outflows, 0);
  const lastMonth = months[months.length - 1];
  const minMonth = months.reduce((min, m) => (m.endBalance < min.endBalance ? m : min), months[0]);

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <IndicatorCard
        label="Saldo minimo previsto"
        value={formatEur(minMonth.endBalance)}
        hint={`a ${fmtMonth(minMonth.month)}`}
        icon={TrendingDown}
        tone={minMonth.negative ? "destructive" : "default"}
      />
      <IndicatorCard
        label="Saldo a fine periodo"
        value={formatEur(lastMonth.endBalance)}
        hint={fmtMonth(lastMonth.month)}
        icon={Wallet}
        tone={lastMonth.negative ? "destructive" : "default"}
      />
      <IndicatorCard
        label="Entrate previste"
        value={formatEur(totalInflows)}
        hint={`su ${months.length} mesi`}
        icon={ArrowUpRight}
      />
      <IndicatorCard
        label="Uscite previste"
        value={formatEur(totalOutflows)}
        hint={`su ${months.length} mesi`}
        icon={ArrowDownRight}
      />
    </div>
  );
}

export default async function ProspettivePage({
  searchParams,
}: {
  searchParams: Promise<{
    applied?: string;
    months?: string;
    includeInvoices?: string;
    includeExpectedPayments?: string;
    includeOpenQuotes?: string;
    includeFixedCosts?: string;
    includeRecurringIncomes?: string;
    excludeTaxAccounts?: string;
  }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!canReadForecast(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>Riservato a chi ha accesso al modulo Prospettive.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const sp = await searchParams;
  // Le checkbox HTML inviano un valore solo se spuntate: al primo accesso
  // (form mai inviato) usiamo i default; dopo l'invio, assenza = disattivata.
  const applied = sp.applied === "1";
  const flag = (v: string | undefined, def: boolean) =>
    applied ? v === "true" : def;

  const opts = {
    months: sp.months ?? "6",
    includeInvoices: flag(sp.includeInvoices, true),
    includeExpectedPayments: flag(sp.includeExpectedPayments, true),
    includeOpenQuotes: flag(sp.includeOpenQuotes, false),
    includeFixedCosts: flag(sp.includeFixedCosts, true),
    includeRecurringIncomes: flag(sp.includeRecurringIncomes, true),
    excludeTaxAccounts: flag(sp.excludeTaxAccounts, false),
  };

  const forecast = await getForecast(actor, opts);
  const minBalance = Math.min(...forecast.months.map((m) => m.endBalance));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Prospettive soldi"
        description="Proiezione del saldo di cassa nei prossimi mesi. Solo previsionale, non modifica nulla."
      />

      <Card>
        <CardHeader>
          <CardTitle>Parametri</CardTitle>
          <CardDescription>
            Saldo di partenza: {formatEur(forecast.startingBalance)}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form method="get" className="flex flex-wrap items-end gap-4">
            <input type="hidden" name="applied" value="1" />
            <div className="grid gap-1.5">
              <Label htmlFor="months">Mesi</Label>
              <Input
                id="months"
                name="months"
                type="number"
                min={1}
                max={60}
                defaultValue={opts.months}
                className="w-24"
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="includeInvoices"
                value="true"
                defaultChecked={opts.includeInvoices}
                className="h-4 w-4"
              />
              Fatture da incassare
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="includeExpectedPayments"
                value="true"
                defaultChecked={opts.includeExpectedPayments}
                className="h-4 w-4"
              />
              Pagamenti attesi
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="includeOpenQuotes"
                value="true"
                defaultChecked={opts.includeOpenQuotes}
                className="h-4 w-4"
              />
              Preventivi aperti
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="includeFixedCosts"
                value="true"
                defaultChecked={opts.includeFixedCosts}
                className="h-4 w-4"
              />
              Costi fissi
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="includeRecurringIncomes"
                value="true"
                defaultChecked={opts.includeRecurringIncomes}
                className="h-4 w-4"
              />
              Incassi ricorrenti
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="excludeTaxAccounts"
                value="true"
                defaultChecked={opts.excludeTaxAccounts}
                className="h-4 w-4"
              />
              Escludi riserva tasse
            </label>
            <Button type="submit">Aggiorna</Button>
          </form>
        </CardContent>
      </Card>

      <ForecastIndicators months={forecast.months} />

      {minBalance < 0 ? (
        <Card className="border-destructive">
          <CardHeader>
            <CardTitle className="text-destructive">
              Attenzione: saldo negativo previsto
            </CardTitle>
            <CardDescription>
              In almeno un mese la proiezione scende sotto zero ({formatEur(minBalance)}).
            </CardDescription>
          </CardHeader>
        </Card>
      ) : null}

      <ForecastCharts months={forecast.months} />

      <Card>
        <CardHeader>
          <CardTitle>Proiezione mensile</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="py-2 pr-4 font-medium">Mese</th>
                  <th className="py-2 pr-4 text-right font-medium">Saldo iniziale</th>
                  <th className="py-2 pr-4 text-right font-medium">Entrate</th>
                  <th className="py-2 pr-4 text-right font-medium">Uscite</th>
                  <th className="py-2 text-right font-medium">Saldo finale</th>
                </tr>
              </thead>
              <tbody>
                {forecast.months.map((m) => (
                  <tr
                    key={m.month}
                    className={m.negative ? "border-b bg-destructive/10" : "border-b"}
                  >
                    <td className="py-2 pr-4 font-medium">{fmtMonth(m.month)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">
                      {formatEur(m.startBalance)}
                    </td>
                    <td className={cn("py-2 pr-4 text-right tabular-nums", TONE_FG_CLASS.success)}>
                      {m.inflows ? `+ ${formatEur(m.inflows)}` : "—"}
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums text-destructive">
                      {m.outflows ? `- ${formatEur(m.outflows)}` : "—"}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {m.negative ? (
                        <Badge variant="destructive">{formatEur(m.endBalance)}</Badge>
                      ) : (
                        formatEur(m.endBalance)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
