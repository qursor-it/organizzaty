"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { formatEur, formatEurCompact } from "@/lib/format";
import type { ForecastMonth } from "@/modules/forecast/forecast.types";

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
  return `${MONTH_NAMES[Number(m) - 1]} ${y.slice(2)}`;
}

const balanceConfig = {
  endBalance: { label: "Saldo finale", color: "var(--chart-1)" },
} satisfies ChartConfig;

const flowConfig = {
  inflows: { label: "Entrate", color: "var(--chart-2)" },
  outflows: { label: "Uscite", color: "var(--destructive)" },
} satisfies ChartConfig;

export function ForecastCharts({ months }: { months: ForecastMonth[] }) {
  const data = months.map((m) => ({
    month: fmtMonth(m.month),
    startBalance: m.startBalance,
    endBalance: m.endBalance,
    inflows: m.inflows,
    // valore negativo per visualizzare le uscite sotto lo zero nella barra
    outflows: -m.outflows,
    negative: m.negative,
  }));

  const minBalance = Math.min(...months.map((m) => m.endBalance), 0);
  const maxBalance = Math.max(...months.map((m) => m.endBalance), 0);
  // Offset del gradiente: posizione dello zero tra max (top) e min (bottom).
  const zeroOffset =
    maxBalance === minBalance
      ? 0
      : maxBalance / (maxBalance - minBalance);

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Andamento del saldo</CardTitle>
          <CardDescription>
            Proiezione del saldo di cassa a fine di ogni mese. La parte rossa
            indica i mesi sotto zero.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ChartContainer config={balanceConfig} className="aspect-auto h-72 w-full">
            <AreaChart data={data} margin={{ left: 4, right: 12, top: 8 }}>
              <defs>
                <linearGradient id="fillBalance" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset={zeroOffset}
                    stopColor="var(--chart-1)"
                    stopOpacity={0.4}
                  />
                  <stop
                    offset={zeroOffset}
                    stopColor="var(--destructive)"
                    stopOpacity={0.4}
                  />
                </linearGradient>
                <linearGradient id="strokeBalance" x1="0" y1="0" x2="0" y2="1">
                  <stop offset={zeroOffset} stopColor="var(--chart-1)" />
                  <stop offset={zeroOffset} stopColor="var(--destructive)" />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="month"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={56}
                tickFormatter={formatEurCompact}
              />
              <ReferenceLine y={0} stroke="var(--border)" strokeDasharray="3 3" />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    formatter={(value) => formatEur(Number(value))}
                  />
                }
              />
              <Area
                dataKey="endBalance"
                type="monotone"
                fill="url(#fillBalance)"
                stroke="url(#strokeBalance)"
                strokeWidth={2}
              />
            </AreaChart>
          </ChartContainer>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Entrate e uscite per mese</CardTitle>
          <CardDescription>
            Flussi previsti mese per mese: entrate sopra, uscite sotto lo zero.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ChartContainer config={flowConfig} className="aspect-auto h-72 w-full">
            <BarChart data={data} margin={{ left: 4, right: 12, top: 8 }} stackOffset="sign">
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="month"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={56}
                tickFormatter={formatEurCompact}
              />
              <ReferenceLine y={0} stroke="var(--border)" />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    formatter={(value, name) => (
                      <div className="flex w-full items-center justify-between gap-3">
                        <span className="text-muted-foreground">
                          {flowConfig[name as keyof typeof flowConfig]?.label}
                        </span>
                        <span className="font-mono font-medium tabular-nums">
                          {formatEur(Math.abs(Number(value)))}
                        </span>
                      </div>
                    )}
                  />
                }
              />
              <Bar
                dataKey="inflows"
                fill="var(--color-inflows)"
                radius={[3, 3, 0, 0]}
                stackId="flow"
              />
              <Bar
                dataKey="outflows"
                fill="var(--color-outflows)"
                radius={[0, 0, 3, 3]}
                stackId="flow"
              />
            </BarChart>
          </ChartContainer>
        </CardContent>
      </Card>
    </div>
  );
}
