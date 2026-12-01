import { Banknote, Landmark, PiggyBank, Receipt } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney } from "@/lib/money";
import type { PersonalFinanceStats } from "@/modules/personal-finance/personal-finance.types";
import { TONE_FG_CLASS } from "@/lib/status-badge";

interface StatItem {
  title: string;
  value: string;
  hint: string;
  icon: React.ReactNode;
  tone?: "ok" | "warn";
}

function toneClass(tone: StatItem["tone"]): string {
  if (tone === "warn") return TONE_FG_CLASS.warning;
  if (tone === "ok") return TONE_FG_CLASS.success;
  return "";
}

/**
 * I 4 numeri dell'anno. Su mobile una sola card con griglia 2×2 e divisori
 * (meno bordi, meno scroll); da lg le 4 card classiche della dashboard.
 */
export function StatsOverview({
  year,
  stats,
}: {
  year: number;
  stats: PersonalFinanceStats;
}) {
  const items: StatItem[] = [
    {
      title: "Fatturato personale",
      value: formatMoney(stats.invoiced),
      icon: <Receipt className="h-4 w-4 text-muted-foreground" />,
      hint: `fatture personali emesse nel ${year}`,
    },
    {
      title: "Incassato",
      value: formatMoney(stats.collected),
      icon: <Banknote className="h-4 w-4 text-muted-foreground" />,
      hint: `${formatMoney(stats.collectedPersonal)} personale · ${formatMoney(stats.collectedCompany)} aziendale`,
    },
    {
      title: "Tasse da pagare",
      value: formatMoney(stats.taxDue),
      icon: <Landmark className="h-4 w-4 text-muted-foreground" />,
      hint: `accantonato ${formatMoney(stats.taxAccrued)} · versato ${formatMoney(stats.taxPaid)}`,
      tone: stats.taxDue > 0 ? "warn" : "ok",
    },
    {
      title: "Netto",
      value: formatMoney(stats.net),
      icon: <PiggyBank className="h-4 w-4 text-muted-foreground" />,
      hint: "incassato − accantonamento tasse",
      tone: "ok",
    },
  ];

  return (
    <>
      <Card className="py-0 lg:hidden">
        <CardContent className="grid grid-cols-2 p-0">
          {items.map((s, i) => (
            <div
              key={s.title}
              className={
                "space-y-0.5 px-4 py-3" +
                (i % 2 === 0 ? " border-r" : "") +
                (i < 2 ? " border-b" : "")
              }
            >
              <p className="flex items-center justify-between gap-1 text-xs font-medium text-muted-foreground">
                <span className="truncate">{s.title}</span>
                {s.icon}
              </p>
              <p className={`text-lg font-bold tabular-nums ${toneClass(s.tone)}`}>
                {s.value}
              </p>
              <p className="text-xs leading-snug text-muted-foreground">
                {s.hint}
              </p>
            </div>
          ))}
        </CardContent>
      </Card>
      <div className="hidden gap-4 lg:grid lg:grid-cols-4">
        {items.map((s) => (
          <Card key={s.title}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">{s.title}</CardTitle>
              {s.icon}
            </CardHeader>
            <CardContent>
              <div className={`text-2xl font-bold ${toneClass(s.tone)}`}>
                {s.value}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{s.hint}</p>
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}
