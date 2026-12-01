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

export interface ProjectRowData {
  id: string;
  name: string;
  clientName: string;
  budgetAmount: number | null;
  estimatedHours: number | null;
  actualHours: number;
  status: string;
}

/**
 * Tabella progetti in stile data-table (checkbox selezione, colonne Nome,
 * Cliente e Stato ordinabili, menu "..." per riga, paginazione numerata) —
 * stessa estetica di TaskDataTable/InvoiceDataTable. La selezione riga è solo
 * di stato/visiva: nessuna azione bulk collegata.
 */
export function ProjectDataTable({
  projects,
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
  projects: ProjectRowData[];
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
  useEffect(() => setSelected(new Set()), [projects]);

  function toggleAll(checked: boolean) {
    setSelected(checked ? new Set(projects.map((p) => p.id)) : new Set());
  }

  function toggleOne(id: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  const allSelected = projects.length > 0 && selected.size === projects.length;
  const someSelected = selected.size > 0 && !allSelected;

  return (
    <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
      <div className="flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
        <FilterBar className="flex-1">
          <FilterSearchInput
            paramKey="search"
            value={search}
            placeholder="Cerca per nome o cliente…"
            aria-label="Cerca progetti"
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

      {projects.length === 0 ? (
        <EmptyState title="Nessun progetto" />
      ) : (
        <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-10">
                <Checkbox
                  checked={someSelected ? "indeterminate" : allSelected}
                  onCheckedChange={(v) => toggleAll(v === true)}
                  aria-label="Seleziona tutti i progetti"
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
              <SortableTableHead
                label="Cliente"
                sortKey="client"
                currentSort={sort}
                currentDir={dir}
                basePath={basePath}
                searchParams={searchParams}
                className="h-11 w-48 font-medium text-muted-foreground"
              />
              <TableHead className="h-11 w-32 text-right font-medium text-muted-foreground">
                Budget
              </TableHead>
              <TableHead className="h-11 w-36 text-right font-medium text-muted-foreground">
                Ore (stim./eff.)
              </TableHead>
              <SortableTableHead
                label="Stato"
                sortKey="status"
                currentSort={sort}
                currentDir={dir}
                basePath={basePath}
                searchParams={searchParams}
                className="h-11 w-28 font-medium text-muted-foreground"
              />
              <TableHead className="h-11 w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {projects.map((p) => {
              const href = `${basePath}/${p.id}`;
              const isSelected = selected.has(p.id);
              return (
                <LinkTableRow
                  href={href}
                  key={p.id}
                  data-state={isSelected ? "selected" : undefined}
                  className="border-border/60 hover:bg-muted/20"
                >
                  <TableCell className="py-3 align-middle">
                    <Checkbox
                      checked={isSelected}
                      onCheckedChange={(v) => toggleOne(p.id, v === true)}
                      aria-label={`Seleziona ${p.name}`}
                    />
                  </TableCell>
                  <TableCell className="py-3 align-middle">
                    <Link
                      href={href}
                      prefetch={false}
                      className="flex min-w-0 max-w-lg items-center gap-2 truncate text-sm font-medium"
                    >
                      <span className="min-w-0 truncate">{p.name}</span>
                    </Link>
                  </TableCell>
                  <TableCell className="py-3 align-middle text-muted-foreground">
                    {p.clientName}
                  </TableCell>
                  <TableCell className="py-3 text-right align-middle tabular-nums font-medium">
                    {p.budgetAmount != null
                      ? formatEur(p.budgetAmount)
                      : "—"}
                  </TableCell>
                  <TableCell className="py-3 text-right align-middle tabular-nums text-muted-foreground">
                    {p.estimatedHours != null ? p.estimatedHours : "—"} / {p.actualHours}
                  </TableCell>
                  <TableCell className="py-3 align-middle">
                    <StatusBadge kind="project" value={p.status} />
                  </TableCell>
                  <TableCell className="py-3 align-middle">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Azioni: ${p.name}`}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-44">
                        <DropdownMenuItem onSelect={() => router.push(href)}>
                          Visualizza progetto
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
          {selected.size} di {projects.length} righe selezionate.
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
