"use client";

import { useId, useState } from "react";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Funnel,
  FunnelChart,
  Label,
  LabelList,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from "recharts";
import {
  Card,
  CardAction,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatEur, formatEurShort } from "@/lib/format";
import { statusLabel } from "@/lib/status-badge";

const PERIOD_OPTIONS = [
  { value: "3", label: "Ultimi 3 mesi" },
  { value: "6", label: "Ultimi 6 mesi" },
  { value: "12", label: "Ultimo anno" },
] as const;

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

const trendConfig = {
  incassi: { label: "Incassi", color: "var(--chart-2)" },
  spese: { label: "Spese", color: "var(--destructive)" },
} satisfies ChartConfig;

const PIE_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];

/** Colore per indice in liste/donut potenzialmente più lunghe dei 5 colori
 * tema: oltre l'indice 5 genera tinte aggiuntive distinte (rotazione ad
 * angolo aureo) invece di far ripetere gli stessi 5 colori. */
function chartColor(i: number): string {
  if (i < PIE_COLORS.length) return PIE_COLORS[i];
  const hue = Math.round((i * 137.508) % 360);
  return `oklch(0.65 0.16 ${hue})`;
}

/** Scala di grigi del tema di riferimento (next-shadcn-admin-dashboard,
 * --chart-1..5 in oklch, chroma 0) — usata al posto dei colori a piena
 * saturazione del nostro tema per i grafici che replicano quel riferimento
 * (Allocazione conti, Pipeline di vendita). */
const NEUTRAL_CHART_COLORS = [
  "oklch(0.87 0 0)",
  "oklch(0.556 0 0)",
  "oklch(0.439 0 0)",
  "oklch(0.371 0 0)",
  "oklch(0.269 0 0)",
];
function neutralChartColor(i: number): string {
  return NEUTRAL_CHART_COLORS[i % NEUTRAL_CHART_COLORS.length];
}

/** Colore di accento per la fetta principale (indice 0, il valore più alto,
 * dato che le liste sono ordinate in modo decrescente) — il resto resta
 * nella scala di grigi neutra. */
const ACCENT_COLOR = "#8f9cf0";
function accentedChartColor(i: number): string {
  return i === 0 ? ACCENT_COLOR : neutralChartColor(i);
}

const OTHER_COLOR = "var(--muted-foreground)";
/** Righe massime mostrate individualmente in donut/liste prima di
 * raggruppare il resto in una voce "Altro" — evita liste troppo lunghe
 * quando i conti/categorie reali sono molti più dei ~5 colori tema. */
const MAX_SLICES = 5;

/** Ordina per valore decrescente e, oltre MAX_SLICES elementi, raggruppa
 * la coda in un'unica voce "Altro" (le prime MAX_SLICES - 1 restano
 * individuali). */
function topWithOther<T>(
  items: T[],
  getValue: (item: T) => number,
): { top: T[]; otherValue: number; otherCount: number } {
  const sorted = [...items].sort((a, b) => getValue(b) - getValue(a));
  if (sorted.length <= MAX_SLICES) {
    return { top: sorted, otherValue: 0, otherCount: 0 };
  }
  const top = sorted.slice(0, MAX_SLICES - 1);
  const rest = sorted.slice(MAX_SLICES - 1);
  return {
    top,
    otherValue: rest.reduce((s, r) => s + getValue(r), 0),
    otherCount: rest.length,
  };
}

/** Card "Flusso di cassa": andamento incassi/spese divergente, con selettore periodo. */
export function CashFlowChart({
  trend,
  className,
}: {
  trend: { month: string; incassi: number; spese: number }[];
  className?: string;
}) {
  const [months, setMonths] = useState<(typeof PERIOD_OPTIONS)[number]["value"]>("12");
  const visibleTrend = trend.slice(-Number(months));

  const trendData = visibleTrend.map((t) => ({
    month: fmtMonth(t.month),
    incassi: t.incassi,
    // Negativo apposta: il grafico è "divergente" (incassi sopra lo zero,
    // spese sotto), stackId li combina in un'unica colonna per mese.
    spese: -t.spese,
  }));
  const incomeTotal = visibleTrend.reduce((s, t) => s + t.incassi, 0);
  const expenseTotal = visibleTrend.reduce((s, t) => s + t.spese, 0);

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="text-base">Flusso di cassa</CardTitle>
        <CardDescription>Andamento effettivo, incassato e speso per mese</CardDescription>
        <CardAction>
          <Select
            value={months}
            onValueChange={(v) => setMonths(v as (typeof PERIOD_OPTIONS)[number]["value"])}
          >
            <SelectTrigger size="sm" className="w-40" aria-label="Periodo">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" position="popper">
              {PERIOD_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 divide-x border-t border-b py-4">
          <div className="flex items-center justify-center gap-3">
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
              style={{ backgroundColor: "color-mix(in oklch, var(--chart-2) 15%, transparent)", color: "var(--chart-2)" }}
            >
              <ArrowDownLeft className="h-5 w-5" />
            </span>
            <div className="flex flex-col">
              <span className="text-xs text-muted-foreground">Incassi</span>
              <span className="text-xl font-semibold tabular-nums">{formatEur(incomeTotal)}</span>
            </div>
          </div>
          <div className="flex items-center justify-center gap-3">
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
              style={{ backgroundColor: "color-mix(in oklch, var(--destructive) 15%, transparent)", color: "var(--destructive)" }}
            >
              <ArrowUpRight className="h-5 w-5" />
            </span>
            <div className="flex flex-col">
              <span className="text-xs text-muted-foreground">Spese</span>
              <span className="text-xl font-semibold tabular-nums">{formatEur(expenseTotal)}</span>
            </div>
          </div>
        </div>

        <ChartContainer config={trendConfig} className="aspect-auto h-64 w-full">
          <BarChart
            data={trendData}
            stackOffset="sign"
            margin={{ left: 4, right: 12, top: 8 }}
          >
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
              tickFormatter={formatEurShort}
            />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  formatter={(value, name) => (
                    <div className="flex w-full items-center justify-between gap-3">
                      <span className="text-muted-foreground">
                        {trendConfig[name as keyof typeof trendConfig]?.label}
                      </span>
                      <span className="font-mono font-medium tabular-nums">
                        {formatEur(Math.abs(Number(value)))}
                      </span>
                    </div>
                  )}
                />
              }
            />
            <ChartLegend content={<ChartLegendContent />} />
            <Bar
              dataKey="incassi"
              stackId="cashflow"
              fill="var(--color-incassi)"
              radius={[3, 3, 0, 0]}
            />
            <Bar
              dataKey="spese"
              stackId="cashflow"
              fill="var(--color-spese)"
              radius={[0, 0, 3, 3]}
            />
          </BarChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

const leadFlowConfig = {
  count: { label: "Lead", color: "var(--muted-foreground)" },
} satisfies ChartConfig;

/** Card "Flusso lead qualificati": lead acquisiti per mese (barre) + totale
 * e convertiti in clienti, ispirata a "Qualified Lead Flow" di
 * next-shadcn-admin-dashboard/crm. */
export function LeadFlowChart({
  leadFlow,
  className,
}: {
  leadFlow: { months: { month: string; count: number }[]; total: number; converted: number };
  className?: string;
}) {
  const [months, setMonths] = useState<(typeof PERIOD_OPTIONS)[number]["value"]>("12");
  const patternId = `lead-flow-pattern-${useId().replace(/:/g, "")}`;
  const chartData = leadFlow.months
    .slice(-Number(months))
    .map((m) => ({ month: fmtMonth(m.month), count: m.count }));
  const convertedPct =
    leadFlow.total > 0 ? Math.round((leadFlow.converted / leadFlow.total) * 100) : 0;

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="text-base">Flusso lead qualificati</CardTitle>
        <CardDescription>Lead acquisiti per mese</CardDescription>
        <CardAction>
          <Select
            value={months}
            onValueChange={(v) => setMonths(v as (typeof PERIOD_OPTIONS)[number]["value"])}
          >
            <SelectTrigger size="sm" className="w-40" aria-label="Periodo">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" position="popper">
              {PERIOD_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardAction>
      </CardHeader>
      <CardContent>
        {leadFlow.total === 0 ? (
          <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">
            Nessun lead acquisito
          </div>
        ) : (
          <div className="flex flex-col gap-6 lg:flex-row">
            <ChartContainer config={leadFlowConfig} className="aspect-auto h-64 w-full flex-1">
              <BarChart
                data={chartData}
                margin={{ left: 4, right: 12, top: 8 }}
                barCategoryGap="5%"
              >
                <defs>
                  <pattern
                    id={patternId}
                    patternUnits="userSpaceOnUse"
                    width="6"
                    height="6"
                    patternTransform="rotate(45)"
                  >
                    <rect width="6" height="6" fill="var(--muted)" />
                    <line
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="6"
                      stroke="var(--muted-foreground)"
                      strokeWidth="1.5"
                    />
                  </pattern>
                </defs>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} />
                <YAxis tickLine={false} axisLine={false} width={28} allowDecimals={false} />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      formatter={(value) => (
                        <div className="flex w-full items-center justify-between gap-3">
                          <span className="text-muted-foreground">Lead</span>
                          <span className="font-mono font-medium tabular-nums">
                            {Number(value)}
                          </span>
                        </div>
                      )}
                    />
                  }
                />
                <Bar
                  dataKey="count"
                  fill={`url(#${patternId})`}
                  stroke="var(--border)"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={56}
                />
              </BarChart>
            </ChartContainer>
            <div className="flex w-full shrink-0 flex-col gap-4 lg:w-80">
              <div>
                <div className="text-3xl font-bold tabular-nums">{leadFlow.total}</div>
                <div className="text-sm text-muted-foreground">lead negli ultimi 12 mesi</div>
              </div>
              <div className="space-y-2 rounded-lg border p-3">
                <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Convertiti in clienti
                </div>
                <div className="text-2xl font-bold tabular-nums">{leadFlow.converted}</div>
                <div className="text-xs text-muted-foreground">
                  {convertedPct}% dei lead qualificati convertiti in clienti.
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-foreground"
                    style={{ width: `${convertedPct}%` }}
                  />
                </div>
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>{leadFlow.converted} convertiti</span>
                  <span>{leadFlow.total} qualificati</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const ALL_TYPES = "all";

/** Card "Allocazione conti": ciotola con il saldo di ciascun conto attivo
 * e la relativa quota sul totale (ispirata a "Account Allocation" di
 * next-shadcn-admin-dashboard/finance). Selettore per tipologia di conto:
 * "Tutte le tipologie" raggruppa il saldo per tipo, una tipologia
 * specifica filtra e mostra i singoli conti di quel tipo. */
export function AccountAllocationChart({
  accounts,
  className,
}: {
  accounts: { id: string; name: string; balance: number; type: string }[];
  className?: string;
}) {
  const [selectedType, setSelectedType] = useState<string>(ALL_TYPES);
  const typeOptions = Array.from(new Set(accounts.map((a) => a.type))).sort();

  const total = accounts.reduce((s, a) => s + a.balance, 0);

  let data: { id: string; name: string; balance: number; pct: number; fill: string }[];
  if (selectedType === ALL_TYPES) {
    const byType = new Map<string, number>();
    for (const a of accounts) {
      byType.set(a.type, (byType.get(a.type) ?? 0) + a.balance);
    }
    const grouped = Array.from(byType, ([type, balance]) => ({
      id: type,
      name: statusLabel("moneyAccount", type),
      balance,
    }));
    data = grouped
      .sort((a, b) => b.balance - a.balance)
      .map((g, i) => ({
        ...g,
        pct: total > 0 ? (g.balance / total) * 100 : 0,
        fill: accentedChartColor(i),
      }));
  } else {
    const filtered = accounts.filter((a) => a.type === selectedType);
    const filteredTotal = filtered.reduce((s, a) => s + a.balance, 0);
    const { top, otherValue, otherCount } = topWithOther(filtered, (a) => a.balance);
    data = top.map((a, i) => ({
      id: a.id,
      name: a.name,
      balance: a.balance,
      pct: filteredTotal > 0 ? (a.balance / filteredTotal) * 100 : 0,
      fill: accentedChartColor(i),
    }));
    if (otherCount > 0) {
      data.push({
        id: "other",
        name: `Altri ${otherCount} conti`,
        balance: otherValue,
        pct: filteredTotal > 0 ? (otherValue / filteredTotal) * 100 : 0,
        fill: OTHER_COLOR,
      });
    }
  }
  const displayTotal = selectedType === ALL_TYPES ? total : data.reduce((s, d) => s + d.balance, 0);

  const config: ChartConfig = Object.fromEntries(
    data.map((d) => [d.id, { label: d.name, color: d.fill }]),
  );

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="text-base">Allocazione conti</CardTitle>
        <CardDescription>Saldo per conto attivo</CardDescription>
        <CardAction>
          <Select value={selectedType} onValueChange={setSelectedType}>
            <SelectTrigger size="sm" className="w-44" aria-label="Tipologia">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" position="popper">
              <SelectItem value={ALL_TYPES}>Tutte le tipologie</SelectItem>
              {typeOptions.map((type) => (
                <SelectItem key={type} value={type}>
                  {statusLabel("moneyAccount", type)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col justify-center">
        {data.length === 0 ? (
          <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">
            Nessun conto attivo
          </div>
        ) : (
          <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
            <ChartContainer config={config} className="aspect-square h-[200px] shrink-0">
              <PieChart>
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      nameKey="id"
                      formatter={(value, _name, item) => (
                        <div className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs">
                          <span className="text-muted-foreground">
                            {config[item.payload?.id as string]?.label}
                          </span>
                          <span className="font-mono font-medium tabular-nums">
                            {formatEur(Number(value))}
                          </span>
                        </div>
                      )}
                    />
                  }
                />
                <Pie
                  data={data}
                  dataKey="balance"
                  nameKey="id"
                  innerRadius={52}
                  strokeWidth={4}
                >
                  {data.map((d) => (
                    <Cell key={d.id} fill={d.fill} />
                  ))}
                  <Label
                    content={({ viewBox }) => {
                      if (!viewBox || !("cx" in viewBox)) return null;
                      return (
                        <text
                          x={viewBox.cx}
                          y={viewBox.cy}
                          textAnchor="middle"
                          dominantBaseline="middle"
                        >
                          <tspan
                            x={viewBox.cx}
                            y={(viewBox.cy ?? 0) - 10}
                            className="fill-muted-foreground text-xs"
                          >
                            Totale
                          </tspan>
                          <tspan
                            x={viewBox.cx}
                            y={(viewBox.cy ?? 0) + 14}
                            className="fill-foreground text-lg font-bold"
                          >
                            {formatEurShort(displayTotal)}
                          </tspan>
                        </text>
                      );
                    }}
                  />
                </Pie>
              </PieChart>
            </ChartContainer>
            <div className="w-full min-w-0 flex-1 space-y-3">
              {data.map((d) => (
                <div key={d.id} className="min-w-0 space-y-0.5">
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ background: d.fill }}
                    />
                    <span className="truncate">{d.name}</span>
                  </span>
                  <div className="flex items-center justify-between gap-2">
                    <span className="shrink-0 text-sm font-semibold whitespace-nowrap tabular-nums">
                      {formatEur(d.balance)}
                    </span>
                    <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
                      {d.pct.toFixed(1)}%
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Card "Spese per categoria": totale + barra segmentata orizzontale + lista
 * nome/percentuale, sulle spese pagate raggruppate per categoria (replica di
 * "Spending Breakdown" di next-shadcn-admin-dashboard/finance-v1). */
export function ExpensesByCategoryChart({
  categories,
  className,
}: {
  categories: { id: string; name: string; amount: number; color: string | null }[];
  className?: string;
}) {
  const total = categories.reduce((s, c) => s + c.amount, 0);
  const { top, otherValue, otherCount } = topWithOther(categories, (c) => c.amount);
  const data = top.map((c, i) => ({
    id: c.id,
    name: c.name,
    amount: c.amount,
    pct: total > 0 ? (c.amount / total) * 100 : 0,
    fill: c.color || chartColor(i),
  }));
  if (otherCount > 0) {
    data.push({
      id: "other",
      name: `Altre ${otherCount} categorie`,
      amount: otherValue,
      pct: total > 0 ? (otherValue / total) * 100 : 0,
      fill: OTHER_COLOR,
    });
  }

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="text-base">Spese per categoria</CardTitle>
        <CardDescription>Distribuzione delle spese per categoria</CardDescription>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">
            Nessuna spesa registrata
          </div>
        ) : (
          <div className="space-y-5">
            <div className="text-2xl font-medium tabular-nums">{formatEur(total)}</div>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
              {data.map((d) => (
                <div
                  key={d.id}
                  style={{ width: `${d.pct}%`, background: d.fill }}
                  title={`${d.name}: ${d.pct.toFixed(1)}%`}
                />
              ))}
            </div>
            <div className="space-y-3">
              {data.map((d) => (
                <div key={d.id} className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ background: d.fill }}
                    />
                    <span className="truncate">{d.name}</span>
                  </span>
                  <span className="shrink-0 text-sm font-medium tabular-nums">
                    {d.pct.toFixed(0)}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Etichetta di stato nella barra di ProjectsByStatusChart, concordata al
 * plurale quando il conteggio non è 1 ("Attivo"/"Attivi",
 * "Completato"/"Completati" — "In pausa" non si declina). */
function projectStatusFlowLabel(status: string, count: number): string {
  if (status === "active") return count === 1 ? "Attivo" : "Attivi";
  if (status === "completed") return count === 1 ? "Completato" : "Completati";
  return statusLabel("project", status);
}

/** Card "Progetti per stato": conteggio attivi/in pausa/completati con barra
 * proporzionale per riga (ispirata a "Achievement by Year" di
 * shadcnuikit.com/dashboard/project-management, adattata dagli anni agli
 * stati progetto). */
export function ProjectsByStatusChart({
  projectsByStatus,
  className,
}: {
  projectsByStatus: { status: string; count: number }[];
  className?: string;
}) {
  const max = Math.max(1, ...projectsByStatus.map((p) => p.count));

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="text-base">Progetti per stato</CardTitle>
        <CardDescription>Attivi, in pausa e completati</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {projectsByStatus.every((p) => p.count === 0) ? (
          <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">
            Nessun progetto
          </div>
        ) : (
          projectsByStatus.map((p) => {
            const pct = Math.max(14, (p.count / max) * 100);
            return (
              <div key={p.status} className="space-y-1.5">
                <div className="text-sm">
                  <span className="text-xl font-semibold tabular-nums">{p.count}</span>{" "}
                  <span className="text-muted-foreground">
                    {p.count === 1 ? "progetto" : "progetti"}
                  </span>
                </div>
                <div className="h-7 w-full overflow-hidden rounded-md bg-muted">
                  <div
                    className="flex h-full items-center truncate rounded-md bg-foreground px-3 text-xs font-medium whitespace-nowrap text-background"
                    style={{ width: `${pct}%` }}
                  >
                    {projectStatusFlowLabel(p.status, p.count)}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}

const salesPipelineConfig = {
  count: { label: "Lead", color: NEUTRAL_CHART_COLORS[0] },
  status: { label: "Fase" },
} satisfies ChartConfig;

/** Card "Sales Pipeline": funnel nuovo → contattato → preventivo inviato →
 * vinto, replica di "Sales Pipeline" in next-shadcn-admin-dashboard/crm-v1
 * (stesso recharts <Funnel>, non un'approssimazione fatta a mano). */
export function SalesPipelineFunnel({
  leadFunnel,
  className,
}: {
  leadFunnel: { status: string; count: number }[];
  className?: string;
}) {
  const data = leadFunnel.map((s, i) => ({
    status: statusLabel("lead", s.status),
    count: s.count,
    fill: neutralChartColor(i),
  }));

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="text-base">Pipeline di vendita</CardTitle>
      </CardHeader>
      <CardContent className="size-full">
        {leadFunnel.every((s) => s.count === 0) ? (
          <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">
            Nessun lead
          </div>
        ) : (
          <ChartContainer config={salesPipelineConfig} className="h-56 w-full">
            <FunnelChart margin={{ left: 16, right: 64, top: 8, bottom: 8 }}>
              <Funnel dataKey="count" data={data} className="stroke-2 stroke-card">
                <LabelList
                  className="fill-foreground stroke-0 text-xs"
                  dataKey="status"
                  position="right"
                  offset={18}
                />
                <LabelList
                  className="fill-foreground stroke-0 text-xs"
                  dataKey="count"
                  position="left"
                  offset={18}
                />
              </Funnel>
            </FunnelChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
