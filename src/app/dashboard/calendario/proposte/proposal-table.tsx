"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Copy, MoreHorizontal, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
import { StatusBadge, SOFT_TONE_CLASS, TONE_FG_CLASS, TONE_DOT_CLASS, statusTone } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import { DataTablePagination } from "../../_components/data-table-pagination";
import { FilterBar, FilterSearchInput, FilterSelect } from "../../_components/filter-bar";
import { EVENT_SOLID_CLASS, eventTone } from "../event-tone";
import { CancelProposalMenuItem } from "./proposal-actions";
import { ProposalAvatarStack } from "./proposal-avatar";
import { ProposalDialog } from "./proposal-dialog";

export interface ProposalRowData {
  id: string;
  title: string;
  status: string;
  clientId: string | null;
  clientName: string | null;
  /** "3 orari candidati · 8 – 10 settembre" / "Confermata per ven 12 set · 10:00" / "Annullata". */
  subLabel: string;
  /** Votanti interni distinti su tutti gli slot (dedup), per la pila di avatar. */
  internalVoterIds: string[];
  /** Nomi dei votanti (membri attivi o no), da `resolveUserNames`. */
  voterNames: Record<string, string>;
  externalSelectedCount: number;
  externalDeclined: boolean;
  publicToken: string | null;
  /** hasModuleAccess("manage") oppure creatore: gate di "Annulla" nel menu riga. */
  canManage: boolean;
}

// Etichette al plurale (filtro), diverse da quelle singolari di StatusBadge/CALL_PROPOSAL_STATUS.
const STATUS_FILTER_OPTIONS = [
  { value: "pending", label: "In attesa" },
  { value: "confirmed", label: "Confermate" },
  { value: "cancelled", label: "Annullate" },
];

/** Solo 3 voci sul segmented mobile (niente "Annullate": coerente col mockup). */
const SEGMENTED_OPTIONS = [{ value: "", label: "Tutte" }, ...STATUS_FILTER_OPTIONS.slice(0, 2)];

function urlFor(
  basePath: string,
  searchParams: Record<string, string | undefined>,
  patch: Record<string, string | undefined>,
): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...searchParams, ...patch })) {
    if (v) qs.set(k, v);
  }
  const s = qs.toString();
  return s ? `${basePath}?${s}` : basePath;
}

function copyPublicLink(token: string): void {
  const url = `${window.location.origin}/call/${token}`;
  navigator.clipboard.writeText(url);
  toast.success("Link copiato");
}

/** Pila di voti interni + pillola/testo sulla risposta del destinatario esterno. */
function DisponibilitaCell({
  row,
  users,
}: {
  row: ProposalRowData;
  users: { id: string; name: string }[];
}) {
  const hasVoters = row.internalVoterIds.length > 0;
  if (!hasVoters && row.externalSelectedCount === 0 && !row.externalDeclined) {
    return <span className="text-sm text-muted-foreground">Nessuna risposta</span>;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {hasVoters ? (
        <ProposalAvatarStack userIds={row.internalVoterIds} users={users} names={row.voterNames} size="sm" />
      ) : null}
      {row.externalSelectedCount > 0 ? (
        <span className={cn("inline-flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", SOFT_TONE_CLASS.info)}>
          <Check className="size-2.5" />
          Esterno: {row.externalSelectedCount}{" "}
          {row.externalSelectedCount === 1 ? "orario scelto" : "orari scelti"}
        </span>
      ) : row.externalDeclined ? (
        <span className={cn("text-xs font-medium whitespace-nowrap", TONE_FG_CLASS.warning)}>
          Ha rifiutato gli orari
        </span>
      ) : null}
    </div>
  );
}

/** Menu "..." di riga: apri, copia link pubblico (se pending e condivisa), annulla. */
function RowMenu({ row, href }: { row: ProposalRowData; href: string }) {
  const router = useRouter();
  const showCopy = row.publicToken && row.status === "pending";
  const showCancel = row.canManage && row.status === "pending";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Azioni: ${row.title}`}
          onClick={(e) => e.stopPropagation()}
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem onSelect={() => router.push(href)}>Apri</DropdownMenuItem>
        {showCopy ? (
          <DropdownMenuItem
            onSelect={(e) => {
              e.preventDefault();
              copyPublicLink(row.publicToken as string);
            }}
          >
            <Copy className="size-4" />
            Copia link pubblico
          </DropdownMenuItem>
        ) : null}
        {showCancel ? <CancelProposalMenuItem proposalId={row.id} /> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}


function EmptyState({ hasFilters }: { hasFilters: boolean }) {
  return (
    <div className="flex flex-col items-center gap-2 p-10 text-center">
      <p className="text-sm text-muted-foreground">
        {hasFilters ? "Nessuna proposta corrisponde ai filtri." : "Nessuna proposta ancora."}
      </p>
      {!hasFilters ? (
        <p className="text-xs text-muted-foreground">
          Creane una per raccogliere disponibilità prima di fissare una call.
        </p>
      ) : null}
    </div>
  );
}

export function ProposalTable({
  proposals,
  users,
  clients,
  basePath,
  searchParams,
  page,
  pageSize,
  total,
  search,
  status,
  clientId,
  clientOptions,
}: {
  proposals: ProposalRowData[];
  users: { id: string; name: string; googleCalendarEmail: string | null }[];
  clients: { id: string; name: string }[];
  basePath: string;
  searchParams: Record<string, string | undefined>;
  page: number;
  pageSize: number;
  total: number;
  search: string;
  status: string;
  clientId: string;
  clientOptions: { value: string; label: string }[];
}) {
  const router = useRouter();
  const hasFilters = Boolean(search || status || clientId);

  return (
    <>
      {/* Desktop: data-table con filtri, righe cliccabili, paginazione numerata. */}
      <div className="hidden overflow-hidden rounded-xl border border-border/70 bg-background md:block">
        <FilterBar className="border-b px-4 py-3">
          <FilterSearchInput
            paramKey="search"
            value={search}
            placeholder="Cerca proposta…"
            aria-label="Cerca proposta"
            className="h-9 w-full sm:w-64"
          />
          <FilterSelect
            paramKey="status"
            value={status}
            placeholder="Stato: Tutte"
            options={STATUS_FILTER_OPTIONS}
            className="h-9 w-full sm:w-40"
            ariaLabel="Filtra per stato"
          />
          <FilterSelect
            paramKey="clientId"
            value={clientId}
            placeholder="Cliente: Tutti"
            options={clientOptions}
            className="h-9 w-full sm:w-48"
            ariaLabel="Filtra per cliente"
          />
        </FilterBar>

        {proposals.length === 0 ? (
          <EmptyState hasFilters={hasFilters} />
        ) : (
          <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="h-11 w-[34%] font-medium text-muted-foreground">
                  Proposta
                </TableHead>
                <TableHead className="h-11 w-[20%] font-medium text-muted-foreground">
                  Cliente
                </TableHead>
                <TableHead className="h-11 w-[22%] font-medium text-muted-foreground">
                  Disponibilità
                </TableHead>
                <TableHead className="h-11 w-[14%] font-medium text-muted-foreground">
                  Stato
                </TableHead>
                <TableHead className="h-11 w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {proposals.map((row) => {
                const href = `${basePath}/${row.id}`;
                return (
                  <TableRow
                    key={row.id}
                    onClick={() => router.push(href)}
                    className="cursor-pointer border-border/60 hover:bg-muted/40"
                  >
                    <TableCell className="py-3 align-middle">
                      <div className="text-sm font-medium">{row.title}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {row.subLabel}
                      </div>
                    </TableCell>
                    <TableCell className="py-3 align-middle">
                      {row.clientId ? (
                        <span className="flex items-center gap-2 text-sm">
                          <span
                            className={cn(
                              "size-2 shrink-0 rounded-full",
                              EVENT_SOLID_CLASS[eventTone(row.clientId)],
                            )}
                          />
                          {row.clientName ?? "—"}
                        </span>
                      ) : (
                        <span className="text-sm text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="py-3 align-middle">
                      <DisponibilitaCell row={row} users={users} />
                    </TableCell>
                    <TableCell className="py-3 align-middle">
                      <StatusBadge kind="callProposal" value={row.status} />
                    </TableCell>
                    <TableCell className="py-3 text-right align-middle">
                      <RowMenu row={row} href={href} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}

        <div className="flex flex-col gap-3 border-t px-4 py-4 md:flex-row md:items-center md:justify-between">
          <p className="text-sm text-muted-foreground">
            {total} {total === 1 ? "proposta" : "proposte"}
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

      {/* Mobile: segmented di stato + card impilate + FAB. */}
      <div className="space-y-3 md:hidden">
        <div className="inline-flex w-full items-center gap-0.5 rounded-lg bg-muted p-[3px]">
          {SEGMENTED_OPTIONS.map((opt) => (
            <Link
              key={opt.value}
              href={urlFor(basePath, searchParams, { status: opt.value || undefined, page: undefined })}
              className={cn(
                "flex-1 rounded-md py-1.5 text-center text-sm font-medium whitespace-nowrap transition-all",
                status === opt.value
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground",
              )}
            >
              {opt.label}
            </Link>
          ))}
        </div>

        {proposals.length === 0 ? (
          <EmptyState hasFilters={hasFilters} />
        ) : (
          <div className="space-y-2.5">
            {proposals.map((row) => (
              <Link
                key={row.id}
                href={`${basePath}/${row.id}`}
                className="flex items-stretch gap-3 rounded-lg border bg-background p-3 shadow-xs"
              >
                <span
                  className={cn(
                    "w-[3px] shrink-0 rounded-full",
                    TONE_DOT_CLASS[statusTone("callProposal", row.status)],
                  )}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-base font-medium">{row.title}</span>
                    <StatusBadge kind="callProposal" value={row.status} className="shrink-0" />
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {[row.clientName, row.subLabel].filter(Boolean).join(" · ")}
                  </div>
                  {row.internalVoterIds.length > 0 ||
                  row.externalSelectedCount > 0 ||
                  row.externalDeclined ? (
                    <div className="mt-2">
                      <DisponibilitaCell row={row} users={users} />
                    </div>
                  ) : null}
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>

      <ProposalDialog
        clients={clients}
        users={users}
        trigger={
          <button
            type="button"
            aria-label="Nuova proposta"
            className="fixed right-4 bottom-5 z-10 flex size-13 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg md:hidden"
          >
            <Plus className="size-6" />
          </button>
        }
      />
    </>
  );
}
