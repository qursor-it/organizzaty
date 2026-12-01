import { formatEur } from "@/lib/format";
import { CategoryDot, UNCATEGORIZED_COLOR } from "./category-dot";

export interface CategoryBreakdownItem {
  id: string;
  label: string;
  color: string | null;
  amount: number;
}

// Oltre questa soglia il resto si accorpa in "Altre" (evita una barra
// illeggibile con troppi segmenti sottili, vedi dataviz skill).
const MAX_SEGMENTS = 7;

/**
 * Ripartizione per categoria: barra impilata (identità = colore categoria,
 * già scelto dall'utente) + legenda con importo e percentuale — mai il solo
 * colore a portare l'informazione, ogni voce è anche etichettata in testo.
 */
export function CategoryBreakdown({ items }: { items: CategoryBreakdownItem[] }) {
  const total = items.reduce((s, i) => s + i.amount, 0);
  if (total <= 0) return null;

  const sorted = [...items]
    .filter((i) => i.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  const visible = sorted.slice(0, MAX_SEGMENTS);
  const rest = sorted.slice(MAX_SEGMENTS);
  const restAmount = rest.reduce((s, i) => s + i.amount, 0);
  const segments =
    restAmount > 0
      ? [
          ...visible,
          {
            id: "__other__",
            label: "Altre",
            color: UNCATEGORIZED_COLOR,
            amount: restAmount,
          },
        ]
      : visible;

  return (
    <div className="space-y-3">
      <div className="flex h-6 gap-0.5 overflow-hidden rounded-full bg-muted">
        {segments.map((item) => (
          <div
            key={item.id}
            title={`${item.label}: ${formatEur(item.amount)} (${((item.amount / total) * 100).toFixed(1)}%)`}
            style={{
              width: `${(item.amount / total) * 100}%`,
              backgroundColor: item.color ?? UNCATEGORIZED_COLOR,
            }}
          />
        ))}
      </div>
      <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {segments.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between gap-2 text-sm"
          >
            <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
              <CategoryDot color={item.color} />
              <span className="truncate">{item.label}</span>
            </span>
            <span className="shrink-0 tabular-nums">
              {formatEur(item.amount)}{" "}
              <span className="text-muted-foreground">
                ({((item.amount / total) * 100).toFixed(1)}%)
              </span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
