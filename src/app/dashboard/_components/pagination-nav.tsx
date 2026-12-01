import Link from "next/link";
import { Button } from "@/components/ui/button";

/**
 * Barra di paginazione condivisa per le pagine elenco (server component).
 * Preserva i filtri correnti passati in `params` e nasconde se c'è una sola pagina.
 */
export function PaginationNav({
  page,
  pageSize,
  total,
  itemsLabel = "elementi",
  params = {},
}: {
  page: number;
  pageSize: number;
  total: number;
  itemsLabel?: string;
  params?: Record<string, string | undefined>;
}) {
  const totalPages = Math.ceil(total / pageSize);
  if (totalPages <= 1) return null;

  function pageUrl(p: number) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v) qs.set(k, v);
    }
    qs.set("page", String(p));
    return `?${qs.toString()}`;
  }

  return (
    <div className="mt-4 flex items-center justify-between text-sm text-muted-foreground">
      <span>
        Pagina {page} di {totalPages} · {total} {itemsLabel}
      </span>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} asChild={page > 1}>
          {page > 1 ? (
            // prefetch: le pagine dinamiche non vengono prefetchate di default,
            // senza il click paga un round-trip completo al server.
            <Link href={pageUrl(page - 1)} prefetch={true}>
              ← Precedente
            </Link>
          ) : (
            <span>← Precedente</span>
          )}
        </Button>
        <Button variant="outline" size="sm" disabled={page >= totalPages} asChild={page < totalPages}>
          {page < totalPages ? (
            <Link href={pageUrl(page + 1)} prefetch={true}>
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
