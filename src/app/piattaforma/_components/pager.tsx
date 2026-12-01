import Link from "next/link";
import { Button } from "@/components/ui/button";

/** Precedente e successiva: link veri, la pagina resta un GET che si puo' condividere. */
export function Pager({
  page,
  pageSize,
  total,
  hrefFor,
  itemsLabel = "elementi",
}: {
  page: number;
  pageSize: number;
  total: number;
  hrefFor: (page: number) => string;
  itemsLabel?: string;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, pages);
  return (
    <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
      <span>
        Pagina {current} di {pages} · {total} {itemsLabel}
      </span>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={current <= 1} asChild={current > 1}>
          {current > 1 ? (
            <Link href={hrefFor(current - 1)} prefetch={true}>
              ← Precedente
            </Link>
          ) : (
            <span>← Precedente</span>
          )}
        </Button>
        <Button variant="outline" size="sm" disabled={current >= pages} asChild={current < pages}>
          {current < pages ? (
            <Link href={hrefFor(current + 1)} prefetch={true}>
              Successiva →
            </Link>
          ) : (
            <span>Successiva →</span>
          )}
        </Button>
      </div>
    </div>
  );
}
