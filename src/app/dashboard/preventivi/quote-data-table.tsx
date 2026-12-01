"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatRome } from "@/lib/datetime";
import { StatusBadge } from "@/lib/status-badge";
import { DataTablePagination } from "../_components/data-table-pagination";
import { FilterBar, FilterSearchInput, FilterSelect } from "../_components/filter-bar";
import { SortableTableHead } from "../_components/sortable-table-head";
import { formatEur } from "@/lib/format";
import { EmptyState } from "@/app/dashboard/_components/empty-state";
import { LinkTableRow } from "../_components/link-table-row";
import { duplicateQuoteAction } from "./actions";

export interface QuoteRowData {
  id: string;
  number: string;
  clientName: string;
  title: string;
  totalAmount: number;
  validUntil: string | null;
  status: string;
}

/**
 * Tabella preventivi in stile data-table (checkbox selezione, colonna
 * Cliente ordinabile, menu "..." per riga, paginazione numerata) — stessa
 * estetica di TaskDataTable/InvoiceDataTable/ProjectDataTable.
 */
export function QuoteDataTable({
  quotes,
  basePath,
  searchParams,
  sort,
  dir,
  page,
  pageSize,
  total,
  search,
  status,
  statusOptions,
  clientId,
  clientOptions,
  manage,
}: {
  quotes: QuoteRowData[];
  basePath: string;
  searchParams: Record<string, string | undefined>;
  sort?: string;
  dir?: "asc" | "desc";
  page: number;
  pageSize: number;
  total: number;
  search: string;
  status: string;
  statusOptions: { value: string; label: string }[];
  clientId: string;
  clientOptions: { value: string; label: string }[];
  /** Mostra «Duplica» nel menu riga: stesso permesso di creare un preventivo. */
  manage?: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [, startTransition] = useTransition();

  // Nuova pagina/filtro → la selezione precedente non ha più senso.
  useEffect(() => setSelected(new Set()), [quotes]);

  function duplicate(id: string) {
    startTransition(async () => {
      const res = await duplicateQuoteAction(id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Copia creata", {
        action: { label: "Apri", onClick: () => router.push(`${basePath}/${res.id}`) },
      });
      router.refresh();
    });
  }

  function toggleAll(checked: boolean) {
    setSelected(checked ? new Set(quotes.map((q) => q.id)) : new Set());
  }

  function toggleOne(id: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  const allSelected = quotes.length > 0 && selected.size === quotes.length;
  const someSelected = selected.size > 0 && !allSelected;

  return (
    <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
      <div className="flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
        <FilterBar className="flex-1">
          <FilterSearchInput
            paramKey="search"
            value={search}
            placeholder="Cerca per numero, titolo o cliente…"
            aria-label="Cerca preventivi"
            className="h-9 w-full sm:w-64"
          />
          <FilterSelect
            paramKey="status"
            value={status}
            placeholder="Tutti gli stati"
            options={statusOptions}
            className="h-9 w-full sm:w-40"
            ariaLabel="Filtra per stato"
          />
          <FilterSelect
            paramKey="clientId"
            value={clientId}
            placeholder="Tutti i clienti"
            options={clientOptions}
            className="h-9 w-full sm:w-56"
            ariaLabel="Filtra per cliente"
          />
        </FilterBar>
      </div>

      {quotes.length === 0 ? (
        <EmptyState title="Nessun preventivo" />
      ) : (
        <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-10">
                <Checkbox
                  checked={someSelected ? "indeterminate" : allSelected}
                  onCheckedChange={(v) => toggleAll(v === true)}
                  aria-label="Seleziona tutti i preventivi"
                />
              </TableHead>
              <TableHead className="h-11 w-32 font-medium text-muted-foreground">
                Numero
              </TableHead>
              <SortableTableHead
                label="Cliente"
                sortKey="client"
                currentSort={sort}
                currentDir={dir}
                basePath={basePath}
                searchParams={searchParams}
                className="h-11 w-full font-medium text-muted-foreground"
              />
              <TableHead className="h-11 w-48 font-medium text-muted-foreground">
                Titolo
              </TableHead>
              <TableHead className="h-11 w-28 text-right font-medium text-muted-foreground">
                Importo
              </TableHead>
              <TableHead className="h-11 w-32 font-medium text-muted-foreground">
                Scadenza
              </TableHead>
              <TableHead className="h-11 w-28 font-medium text-muted-foreground">
                Stato
              </TableHead>
              <TableHead className="h-11 w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {quotes.map((q) => {
              const href = `${basePath}/${q.id}`;
              const isSelected = selected.has(q.id);
              return (
                <LinkTableRow
                  href={href}
                  key={q.id}
                  data-state={isSelected ? "selected" : undefined}
                  className="border-border/60 hover:bg-muted/20"
                >
                  <TableCell className="py-3 align-middle">
                    <Checkbox
                      checked={isSelected}
                      onCheckedChange={(v) => toggleOne(q.id, v === true)}
                      aria-label={`Seleziona ${q.number}`}
                    />
                  </TableCell>
                  <TableCell className="py-3 align-middle">
                    <Link href={href} prefetch={false} className="font-mono text-sm font-medium">
                      {q.number}
                    </Link>
                  </TableCell>
                  <TableCell className="py-3 align-middle text-muted-foreground">
                    {q.clientName}
                  </TableCell>
                  <TableCell className="max-w-xs truncate py-3 align-middle text-muted-foreground">
                    {q.title}
                  </TableCell>
                  <TableCell className="py-3 text-right align-middle tabular-nums font-medium">
                    {formatEur(q.totalAmount)}
                  </TableCell>
                  <TableCell className="py-3 align-middle tabular-nums text-muted-foreground">
                    {q.validUntil
                      ? formatRome(new Date(q.validUntil), {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                        })
                      : "—"}
                  </TableCell>
                  <TableCell className="py-3 align-middle">
                    <StatusBadge kind="quote" value={q.status} />
                  </TableCell>
                  <TableCell className="py-3 align-middle">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Azioni: ${q.number}`}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-44">
                        <DropdownMenuItem onSelect={() => router.push(href)}>
                          Visualizza preventivo
                        </DropdownMenuItem>
                        {manage ? (
                          <DropdownMenuItem onSelect={() => duplicate(q.id)}>
                            <Copy className="size-3.5" />
                            Duplica
                          </DropdownMenuItem>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </LinkTableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      <div className="flex flex-col gap-3 border-t px-4 py-4 md:flex-row md:items-center md:justify-between">
        <p className="text-sm text-muted-foreground">
          {selected.size} di {quotes.length} righe selezionate.
        </p>
        <DataTablePagination
          page={page}
          pageSize={pageSize}
          total={total}
          basePath={basePath}
          searchParams={searchParams}
        />
      </div>
    </div>
  );
}
