"use client";

import Link from "next/link";
import { Star } from "lucide-react";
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
import { EmptyState } from "@/app/dashboard/_components/empty-state";
import { DataTablePagination } from "../_components/data-table-pagination";
import { FilterBar, FilterSearchInput, FilterSelect } from "../_components/filter-bar";
import { LinkTableRow } from "../_components/link-table-row";
import { SortableTableHead } from "../_components/sortable-table-head";

export interface CandidateRowData {
  id: string;
  name: string;
  email: string | null;
  position: string | null;
  status: string;
  interviewCount: number;
  nextInterviewAt: Date | null;
  averageScore: number | null;
  ratingCount: number;
}

function interviewsLabel(row: CandidateRowData): string {
  if (row.nextInterviewAt) {
    return `Prossimo: ${formatRome(row.nextInterviewAt, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
  }
  if (row.interviewCount === 0) return "Nessuno";
  return row.interviewCount === 1 ? "1 colloquio" : `${row.interviewCount} colloqui`;
}

/** Tabella dei candidati: stessa estetica delle altre data-table (lead, progetti). */
export function CandidateDataTable({
  candidates,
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
  candidates: CandidateRowData[];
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
  return (
    <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
      <div className="flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
        <FilterBar className="flex-1">
          <FilterSearchInput
            paramKey="search"
            value={search}
            placeholder="Cerca per nome, email, posizione…"
            aria-label="Cerca candidati"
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

      {candidates.length === 0 ? (
        <EmptyState title="Nessun candidato" />
      ) : (
        <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <SortableTableHead
                label="Candidato"
                sortKey="name"
                currentSort={sort}
                currentDir={dir}
                basePath={basePath}
                searchParams={searchParams}
                className="h-11 w-full font-medium text-muted-foreground"
              />
              <SortableTableHead
                label="Posizione"
                sortKey="position"
                currentSort={sort}
                currentDir={dir}
                basePath={basePath}
                searchParams={searchParams}
                className="h-11 w-56 font-medium text-muted-foreground"
              />
              <TableHead className="h-11 w-44 font-medium text-muted-foreground">Colloqui</TableHead>
              <TableHead className="h-11 w-24 text-right font-medium text-muted-foreground">Voto</TableHead>
              <TableHead className="h-11 w-32 font-medium text-muted-foreground">Stato</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {candidates.map((c) => {
              const href = `${basePath}/${c.id}`;
              return (
                <LinkTableRow href={href} key={c.id} className="border-border/60 hover:bg-muted/20">
                  <TableCell className="py-3 align-middle">
                    <Link href={href} prefetch={false} className="block min-w-0 max-w-lg">
                      <span className="block truncate text-sm font-medium">{c.name}</span>
                      {c.email ? (
                        <span className="block truncate text-xs text-muted-foreground">{c.email}</span>
                      ) : null}
                    </Link>
                  </TableCell>
                  <TableCell className="py-3 align-middle text-muted-foreground">{c.position ?? "—"}</TableCell>
                  <TableCell className="py-3 align-middle text-sm text-muted-foreground">
                    {interviewsLabel(c)}
                  </TableCell>
                  <TableCell className="py-3 text-right align-middle tabular-nums">
                    {c.averageScore != null ? (
                      <span
                        className="inline-flex items-center gap-1"
                        title={`Media di ${c.ratingCount} ${c.ratingCount === 1 ? "voto" : "voti"}`}
                      >
                        <Star className="size-3.5 fill-amber-400 text-amber-400" aria-hidden />
                        {c.averageScore.toLocaleString("it-IT")}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="py-3 align-middle">
                    <StatusBadge kind="candidate" value={c.status} />
                  </TableCell>
                </LinkTableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      <div className="flex justify-end border-t px-4 py-4">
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
