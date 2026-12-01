"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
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
import { formatEur } from "@/lib/format";
import { StatusBadge } from "@/lib/status-badge";
import { DataTablePagination } from "../_components/data-table-pagination";
import { FilterBar, FilterSearchInput, FilterSelect } from "../_components/filter-bar";
import { SortableTableHead } from "../_components/sortable-table-head";
import { LinkTableRow } from "../_components/link-table-row";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

export interface ClientRowData {
  id: string;
  name: string;
  emailOrVat: string;
  city: string;
  status: string;
  revenue?: number;
}

function revenueLabel(value: number | undefined): string {
  if (!value) return "—";
  return formatEur(value);
}

/**
 * Tabella clienti in stile data-table (checkbox selezione, colonna Nome
 * ordinabile, menu "..." per riga, paginazione numerata) — stessa estetica
 * di TaskDataTable/InvoiceDataTable/ProjectDataTable.
 */
export function ClientDataTable({
  clients,
  showRevenue,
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
}: {
  clients: ClientRowData[];
  showRevenue: boolean;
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
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Nuova pagina/filtro → la selezione precedente non ha più senso.
  useEffect(() => setSelected(new Set()), [clients]);

  function toggleAll(checked: boolean) {
    setSelected(checked ? new Set(clients.map((c) => c.id)) : new Set());
  }

  function toggleOne(id: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  const allSelected = clients.length > 0 && selected.size === clients.length;
  const someSelected = selected.size > 0 && !allSelected;

  return (
    <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
      <div className="flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
        <FilterBar className="flex-1">
          <FilterSearchInput
            paramKey="search"
            value={search}
            placeholder="Cerca per nome, email, P.IVA…"
            aria-label="Cerca clienti"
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
        </FilterBar>
      </div>

      {clients.length === 0 ? (
        <EmptyState title="Nessun cliente" />
      ) : (
        <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-10">
                <Checkbox
                  checked={someSelected ? "indeterminate" : allSelected}
                  onCheckedChange={(v) => toggleAll(v === true)}
                  aria-label="Seleziona tutti i clienti"
                />
              </TableHead>
              <SortableTableHead
                label="Nome"
                sortKey="name"
                currentSort={sort}
                currentDir={dir}
                basePath={basePath}
                searchParams={searchParams}
                className="h-11 w-full font-medium text-muted-foreground"
              />
              <TableHead className="h-11 w-48 font-medium text-muted-foreground">
                Email / P.IVA
              </TableHead>
              <TableHead className="h-11 w-36 font-medium text-muted-foreground">
                Città
              </TableHead>
              <TableHead className="h-11 w-28 font-medium text-muted-foreground">
                Stato
              </TableHead>
              {showRevenue ? (
                <TableHead className="h-11 w-32 text-right font-medium text-muted-foreground">
                  Incassi
                </TableHead>
              ) : null}
              <TableHead className="h-11 w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {clients.map((c) => {
              const href = `${basePath}/${c.id}`;
              const isSelected = selected.has(c.id);
              return (
                <LinkTableRow
                  href={href}
                  key={c.id}
                  data-state={isSelected ? "selected" : undefined}
                  className="border-border/60 hover:bg-muted/20"
                >
                  <TableCell className="py-3 align-middle">
                    <Checkbox
                      checked={isSelected}
                      onCheckedChange={(v) => toggleOne(c.id, v === true)}
                      aria-label={`Seleziona ${c.name}`}
                    />
                  </TableCell>
                  <TableCell className="py-3 align-middle">
                    {/* Niente prefetch automatico: ogni riga sarebbe un render del
                        layout sul server, per righe che quasi nessuno aprirà.
                        Si prefetcha solo quella su cui l'utente sta puntando. */}
                    <Link
                      href={href}
                      prefetch={false}
                      className="flex min-w-0 max-w-lg items-center gap-2 truncate text-sm font-medium"
                    >
                      <span className="min-w-0 truncate">{c.name}</span>
                    </Link>
                  </TableCell>
                  <TableCell className="py-3 align-middle text-muted-foreground">
                    {c.emailOrVat}
                  </TableCell>
                  <TableCell className="py-3 align-middle text-muted-foreground">
                    {c.city}
                  </TableCell>
                  <TableCell className="py-3 align-middle">
                    <StatusBadge kind="client" value={c.status} />
                  </TableCell>
                  {showRevenue ? (
                    <TableCell className="py-3 text-right align-middle tabular-nums text-muted-foreground">
                      {revenueLabel(c.revenue)}
                    </TableCell>
                  ) : null}
                  <TableCell className="py-3 align-middle">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Azioni: ${c.name}`}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-44">
                        <DropdownMenuItem onSelect={() => router.push(href)}>
                          Visualizza cliente
                        </DropdownMenuItem>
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
          {selected.size} di {clients.length} righe selezionate.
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
