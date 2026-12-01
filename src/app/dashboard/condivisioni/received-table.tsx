"use client";

import { Download } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatSize } from "@/lib/format-size";
import { StatusBadge } from "@/lib/status-badge";
import { DataTablePagination } from "../_components/data-table-pagination";
import { FilterBar, FilterSelect } from "../_components/filter-bar";
import { ReceivedRowActions } from "./received-row-actions";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

/** File ricevuto, ridotto a quel che serve per elencarlo e scaricarlo. */
export interface ReceivedFileData {
  id: string;
  fileName: string;
  fileSize: number;
}

export interface ReceivedRowData {
  id: string;
  uploaderName: string;
  /** `completedAt` già formattato (Europe/Rome). */
  receivedAtLabel: string;
  /** Titolo della richiesta da cui è arrivato l'invio. */
  shareTitle: string;
  /** `null` = invio da una richiesta generica, ancora da assegnare. */
  clientId: string | null;
  clientName: string | null;
  message: string | null;
  files: ReceivedFileData[];
  /** Presa in carico: `reviewedAt` valorizzato. */
  reviewed: boolean;
}

const STATUS_FILTER_OPTIONS = [
  { value: "new", label: "Nuovi" },
  { value: "handled", label: "Gestiti" },
];

/**
 * Chip di un file ricevuto: nome, dimensione e download. La route degli
 * allegati serve sia i file ancora appesi alla condivisione sia quelli già
 * passati sotto un cliente dall'assegnazione, quindi il link non cambia mai.
 */
function FileChip({ file }: { file: ReceivedFileData }) {
  return (
    <a
      href={`/api/v1/attachments/${file.id}/download`}
      title={`Scarica ${file.fileName} (${formatSize(file.fileSize)})`}
      className="inline-flex max-w-56 items-center gap-1.5 rounded-md border border-border/70 bg-muted/40 px-2 py-1 text-xs transition-colors hover:bg-muted"
    >
      <Download className="size-3 shrink-0 text-muted-foreground" />
      <span className="truncate">{file.fileName}</span>
      <span className="shrink-0 text-muted-foreground tabular-nums">
        {formatSize(file.fileSize)}
      </span>
    </a>
  );
}

/**
 * Inbox "Ricevuti": gli invii completati arrivati dalle richieste file, con i
 * loro file scaricabili. Stessa estetica data-table dei tab fratelli; i filtri
 * passano dai searchParams, non da stato locale.
 */
export function ReceivedTable({
  rows,
  clients,
  canManage,
  basePath,
  searchParams,
  page,
  pageSize,
  total,
  status,
  clientId,
}: {
  rows: ReceivedRowData[];
  clients: { id: string; name: string }[];
  canManage: boolean;
  basePath: string;
  searchParams: Record<string, string | undefined>;
  page: number;
  pageSize: number;
  total: number;
  status: string;
  clientId: string;
}) {
  const hasFilters = Boolean(status || clientId);

  return (
    <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
      <FilterBar className="border-b px-4 py-3">
        <FilterSelect
          paramKey="status"
          value={status}
          placeholder="Stato: Tutti"
          options={STATUS_FILTER_OPTIONS}
          className="h-9 w-full sm:w-40"
          ariaLabel="Filtra per stato"
        />
        <FilterSelect
          paramKey="clientId"
          value={clientId}
          placeholder="Cliente: Tutti"
          options={clients.map((c) => ({ value: c.id, label: c.name }))}
          className="h-9 w-full sm:w-48"
          ariaLabel="Filtra per cliente"
        />
      </FilterBar>

      {rows.length === 0 ? (
        <EmptyState
          size="default"
          title={
            hasFilters ? "Nessun invio corrisponde ai filtri" : "Nessun file ricevuto"
          }
          hint={
            hasFilters
              ? undefined
              : "Quando qualcuno carica dei file da una richiesta condivisa, l'invio compare qui con il nome di chi l'ha mandato e i suoi file."
          }
        />
      ) : (
        <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="h-11 w-56 font-medium text-muted-foreground">
                Da
              </TableHead>
              <TableHead className="h-11 w-44 font-medium text-muted-foreground">
                Ricevuto
              </TableHead>
              <TableHead className="h-11 w-48 font-medium text-muted-foreground">
                Richiesta
              </TableHead>
              <TableHead className="h-11 w-40 font-medium text-muted-foreground">
                Cliente
              </TableHead>
              <TableHead className="h-11 w-full font-medium text-muted-foreground">
                File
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
                  <div className="max-w-56 truncate text-sm font-medium">
                    {row.uploaderName}
                  </div>
                  {/* Il messaggio dell'esterno sta sotto il nome, troncato: per
                      intero lo si legge nel tooltip nativo. */}
                  {row.message ? (
                    <div
                      className="mt-0.5 max-w-56 truncate text-xs text-muted-foreground"
                      title={row.message}
                    >
                      {row.message}
                    </div>
                  ) : null}
                </TableCell>
                <TableCell className="py-3 align-middle text-muted-foreground tabular-nums">
                  {row.receivedAtLabel}
                </TableCell>
                <TableCell className="py-3 align-middle text-muted-foreground">
                  <span className="block max-w-48 truncate" title={row.shareTitle}>
                    {row.shareTitle}
                  </span>
                </TableCell>
                <TableCell className="py-3 align-middle text-muted-foreground">
                  {row.clientName ?? "—"}
                </TableCell>
                <TableCell className="py-3 align-middle">
                  {row.files.length === 0 ? (
                    <span className="text-sm text-muted-foreground">—</span>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {row.files.map((file) => (
                        <FileChip key={file.id} file={file} />
                      ))}
                    </div>
                  )}
                </TableCell>
                <TableCell className="py-3 align-middle">
                  <StatusBadge kind="shareSubmission" value={row.reviewed ? "handled" : "new"} />
                </TableCell>
                <TableCell className="py-3 text-right align-middle">
                  <ReceivedRowActions
                    row={row}
                    clients={clients}
                    canManage={canManage}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <div className="flex flex-col gap-3 border-t px-4 py-4 md:flex-row md:items-center md:justify-between">
        <p className="text-sm text-muted-foreground">
          {total} {total === 1 ? "invio ricevuto" : "invii ricevuti"}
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
