"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const PAGE_SIZE_OPTIONS = [10, 20, 30, 50];

/**
 * Paginazione numerata + selettore "righe per pagina", per le liste a tabella
 * che vogliono questo pattern invece del testuale prev/next di PaginationNav
 * (usato altrove e lasciato invariato).
 */
export function DataTablePagination({
  page,
  pageSize,
  total,
  basePath,
  searchParams,
}: {
  page: number;
  pageSize: number;
  total: number;
  basePath: string;
  searchParams: Record<string, string | undefined>;
}) {
  const router = useRouter();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  function urlFor(patch: Record<string, string | undefined>): string {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...searchParams, pageSize: String(pageSize), ...patch })) {
      if (v) qs.set(k, v);
    }
    return `${basePath}?${qs.toString()}`;
  }

  return (
    <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
      <div className="flex items-center gap-2">
        <span>Righe per pagina</span>
        <Select
          value={String(pageSize)}
          onValueChange={(v) => router.push(urlFor({ pageSize: v, page: "1" }))}
        >
          <SelectTrigger className="h-8 w-[70px]" aria-label="Righe per pagina">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {[...new Set([...PAGE_SIZE_OPTIONS, pageSize])].sort((a, b) => a - b).map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <span>
        Pagina {page} di {totalPages}
      </span>

      <div className="flex items-center gap-1">
        <Button variant="outline" size="icon-sm" disabled={page <= 1} asChild={page > 1}>
          {page > 1 ? (
            <Link href={urlFor({ page: "1" })} aria-label="Prima pagina">
              <ChevronsLeft className="h-4 w-4" />
            </Link>
          ) : (
            <ChevronsLeft className="h-4 w-4" />
          )}
        </Button>
        <Button variant="outline" size="icon-sm" disabled={page <= 1} asChild={page > 1}>
          {page > 1 ? (
            <Link href={urlFor({ page: String(page - 1) })} aria-label="Pagina precedente">
              <ChevronLeft className="h-4 w-4" />
            </Link>
          ) : (
            <ChevronLeft className="h-4 w-4" />
          )}
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          disabled={page >= totalPages}
          asChild={page < totalPages}
        >
          {page < totalPages ? (
            <Link href={urlFor({ page: String(page + 1) })} aria-label="Pagina successiva">
              <ChevronRight className="h-4 w-4" />
            </Link>
          ) : (
            <ChevronRight className="h-4 w-4" />
          )}
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          disabled={page >= totalPages}
          asChild={page < totalPages}
        >
          {page < totalPages ? (
            <Link href={urlFor({ page: String(totalPages) })} aria-label="Ultima pagina">
              <ChevronsRight className="h-4 w-4" />
            </Link>
          ) : (
            <ChevronsRight className="h-4 w-4" />
          )}
        </Button>
      </div>
    </div>
  );
}
