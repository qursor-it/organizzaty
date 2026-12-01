"use client";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DataTablePagination } from "../_components/data-table-pagination";
import { FilterBar, FilterSearchInput, FilterSelect } from "../_components/filter-bar";
import { ShareDialog } from "./share-dialog";
import type { ShareFileData } from "./share-files-dialog";
import { ShareRowActions } from "./share-row-actions";
import { ShareStateBadge, type ShareState } from "./share-state";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

export interface ShareRowData {
  id: string;
  title: string;
  description: string | null;
  type: "download" | "upload";
  clientId: string | null;
  clientName: string | null;
  /** File scaricabili dal link (solo invii). */
  files: ShareFileData[];
  /** Invii completati arrivati sul link (solo richieste). */
  submissionCount: number;
  /** Scadenza già formattata, "—" se il link non scade. */
  expiresAtLabel: string;
  /** "YYYY-MM-DD" per il campo data del dialog di modifica. */
  expiresAtInput: string;
  publicToken: string;
  state: ShareState;
}

/**
 * Il filtro del service ragiona per validità del link ("active" = né revocata
 * né scaduta), non per i tre stati del badge: le opzioni sono due.
 */
const STATE_FILTER_OPTIONS = [
  { value: "active", label: "Attive" },
  { value: "inactive", label: "Non attive" },
];

/**
 * Tabella delle condivisioni di UN tipo (il tab attivo decide quale): stessa
 * estetica data-table di ClientDataTable, con la colonna del conteggio che
 * cambia di significato tra i due versi del flusso — i file che l'esterno può
 * scaricare da un invio, gli invii arrivati su una richiesta.
 */
export function ShareTable({
  rows,
  type,
  clients,
  canManage,
  maxUploadBytes,
  basePath,
  searchParams,
  page,
  pageSize,
  total,
  q,
  clientId,
  state,
}: {
  rows: ShareRowData[];
  type: "download" | "upload";
  clients: { id: string; name: string }[];
  canManage: boolean;
  maxUploadBytes: number;
  basePath: string;
  searchParams: Record<string, string | undefined>;
  page: number;
  pageSize: number;
  total: number;
  q: string;
  clientId: string;
  state: string;
}) {
  const isDownload = type === "download";
  const hasFilters = Boolean(q || clientId || state);

  return (
    <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
      <FilterBar className="border-b px-4 py-3">
        <FilterSearchInput
          paramKey="q"
          value={q}
          placeholder="Cerca per titolo…"
          aria-label="Cerca condivisione"
          className="h-9 w-full sm:w-64"
        />
        <FilterSelect
          paramKey="clientId"
          value={clientId}
          placeholder="Cliente: Tutti"
          options={clients.map((c) => ({ value: c.id, label: c.name }))}
          className="h-9 w-full sm:w-48"
          ariaLabel="Filtra per cliente"
        />
        <FilterSelect
          paramKey="state"
          value={state}
          placeholder="Stato: Tutti"
          options={STATE_FILTER_OPTIONS}
          className="h-9 w-full sm:w-40"
          ariaLabel="Filtra per stato"
        />
      </FilterBar>

      {rows.length === 0 ? (
        <EmptyState
          size="default"
          title={
            hasFilters
              ? "Nessuna condivisione corrisponde ai filtri"
              : isDownload
                ? "Nessun invio ancora"
                : "Nessuna richiesta file ancora"
          }
          action={
            !hasFilters && canManage ? (
              <ShareDialog clients={clients} defaultType={type} />
            ) : null
          }
        />
      ) : (
        <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="h-11 w-full font-medium text-muted-foreground">
                Titolo
              </TableHead>
              <TableHead className="h-11 w-48 font-medium text-muted-foreground">
                Cliente
              </TableHead>
              <TableHead className="h-11 w-28 font-medium text-muted-foreground">
                {isDownload ? "N. file" : "Ricevuti"}
              </TableHead>
              <TableHead className="h-11 w-36 font-medium text-muted-foreground">
                Scadenza
              </TableHead>
              <TableHead className="h-11 w-28 font-medium text-muted-foreground">
                Stato
              </TableHead>
              <TableHead className="h-11 w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id} className="border-border/60 hover:bg-muted/20">
                <TableCell className="py-3 align-middle">
                  <div className="max-w-lg truncate text-sm font-medium">{row.title}</div>
                  {row.description ? (
                    <div className="mt-0.5 max-w-lg truncate text-xs text-muted-foreground">
                      {row.description}
                    </div>
                  ) : null}
                </TableCell>
                <TableCell className="py-3 align-middle text-muted-foreground">
                  {row.clientName ?? "—"}
                </TableCell>
                <TableCell className="py-3 align-middle tabular-nums text-muted-foreground">
                  {isDownload ? row.files.length : row.submissionCount}
                </TableCell>
                <TableCell className="py-3 align-middle text-muted-foreground">
                  {row.expiresAtLabel}
                </TableCell>
                <TableCell className="py-3 align-middle">
                  <ShareStateBadge state={row.state} />
                </TableCell>
                <TableCell className="py-3 text-right align-middle">
                  <ShareRowActions
                    row={row}
                    clients={clients}
                    canManage={canManage}
                    maxUploadBytes={maxUploadBytes}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <div className="flex flex-col gap-3 border-t px-4 py-4 md:flex-row md:items-center md:justify-between">
        <p className="text-sm text-muted-foreground">
          {total} {total === 1 ? "condivisione" : "condivisioni"}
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
