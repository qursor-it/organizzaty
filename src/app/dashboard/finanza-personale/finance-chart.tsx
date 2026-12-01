"use client";

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { formatEurShort } from "@/lib/format";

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

const chartConfig = {
  personal: { label: "Personale", color: "var(--chart-1)" },
  company: { label: "Aziendale", color: "var(--chart-2)" },
} satisfies ChartConfig;

/** Incassato mese per mese, barre impilate personale/aziendale. */
export function FinanceChart({
  year,
  monthly,
}: {
  year: number;
  monthly: { month: number; personal: number; company: number }[];
}) {
  const data = monthly.map((m) => ({
    label: MONTH_NAMES[m.month],
    personal: m.personal,
    company: m.company,
  }));
  const empty = monthly.every((m) => m.personal === 0 && m.company === 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Incassato {year}</CardTitle>
        <CardDescription>
          Mese per mese, fatture personali e quota aziendale.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {empty ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Ancora nessun incasso nel {year}.
          </p>
        ) : (
          <ChartContainer config={chartConfig} className="h-52 w-full sm:h-64">
            <BarChart data={data} margin={{ left: 0, right: 4 }}>
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tickMargin={6}
                interval="preserveStartEnd"
                minTickGap={8}
              />
              <YAxis
                tickFormatter={formatEurShort}
                tickLine={false}
                axisLine={false}
                width={52}
              />
              <ChartTooltip content={<ChartTooltipContent />} />
              <ChartLegend content={<ChartLegendContent />} />
              <Bar
                dataKey="personal"
                stackId="incassato"
                fill="var(--color-personal)"
                radius={[0, 0, 0, 0]}
              />
              <Bar
                dataKey="company"
                stackId="incassato"
                fill="var(--color-company)"
                radius={[3, 3, 0, 0]}
              />
            </BarChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
