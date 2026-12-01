"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatRome } from "@/lib/datetime";
import { formatMoney } from "@/lib/money";
import { isRowOpenClick } from "../_components/link-table-row";

export interface AcceptedQuoteOption {
  id: string;
  number: string;
  title: string | null;
  clientId: string;
  totalAmount: number;
  validUntil: string | null;
}

const PAGE_SIZE = 10;

function scadenza(validUntil: string | null): string {
  return validUntil
    ? formatRome(new Date(validUntil), { day: "2-digit", month: "short", year: "numeric" })
    : "—";
}

/**
 * Ricerca (con debounce) e tabella paginata tra i preventivi accettati.
 * L'azione per riga è delegata al chiamante (renderRowAction): il tab "Da
 * preventivo" del dialog di creazione fattura sottomette un form nativo che
 * fa redirect (incompatibile con ToastForm, che intercetterebbe il redirect
 * come fosse un errore), mentre il dialog "Collega preventivo" usa ToastForm
 * (nessun redirect, resta sulla pagina).
 * Il click sulla riga apre il preventivo in una nuova scheda: la tabella vive
 * in un dialog e navigare via perderebbe il flusso in corso.
 */
export function AcceptedQuotesTable({
  clients,
  initialClientId,
  renderRowAction,
}: {
  clients: { id: string; name: string }[];
  /** Se passato, filtra di default sul cliente (es. quello della fattura corrente). */
  initialClientId?: string;
  renderRowAction: (quote: AcceptedQuoteOption) => ReactNode;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<AcceptedQuoteOption[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const clientName = new Map(clients.map((c) => [c.id, c.name]));

  useEffect(() => setPage(1), [search]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      const qs = new URLSearchParams({
        status: "accepted",
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (search.trim()) qs.set("search", search.trim());
      if (initialClientId) qs.set("clientId", initialClientId);
      fetch(`/api/v1/quotes?${qs}`, { signal: controller.signal })
        .then((r) => r.json())
        .then((json) => {
          setResults(json.data ?? []);
          setTotal(json.pagination?.total ?? 0);
        })
        .catch(() => {
          setResults([]);
          setTotal(0);
        })
        .finally(() => setLoading(false));
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search, page, initialClientId]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-border/70 bg-background">
      <div className="shrink-0 border-b px-4 py-4">
        <Input
          placeholder="Cerca per numero, titolo o cliente…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Cerca preventivo accettato"
          className="h-9 w-full sm:w-80"
        />
      </div>

      {loading ? (
        <p className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
          Ricerca…
        </p>
      ) : results.length === 0 ? (
        <p className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
          Nessun preventivo accettato trovato.
        </p>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="h-11 w-48 font-medium text-muted-foreground">
                  Cliente
                </TableHead>
                <TableHead className="h-11 w-32 font-medium text-muted-foreground">
                  Numero
                </TableHead>
                <TableHead className="h-11 font-medium text-muted-foreground">
                  Titolo
                </TableHead>
                <TableHead className="h-11 w-32 font-medium text-muted-foreground">
                  Scadenza
                </TableHead>
                <TableHead className="h-11 w-32 text-right font-medium text-muted-foreground">
                  Importo
                </TableHead>
                <TableHead className="h-11 w-28" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {results.map((q) => (
                <TableRow
                  key={q.id}
                  title="Apri il preventivo in una nuova scheda"
                  onClick={(e) => {
                    if (isRowOpenClick(e)) window.open(`/dashboard/preventivi/${q.id}`, "_blank");
                  }}
                  className="cursor-pointer border-border/60 hover:bg-muted/40"
                >
                  <TableCell className="py-3 align-middle text-muted-foreground">
                    {clientName.get(q.clientId) ?? "—"}
                  </TableCell>
                  <TableCell className="py-3 align-middle font-medium">
                    {q.number}
                  </TableCell>
                  <TableCell className="py-3 align-middle text-muted-foreground">
                    {q.title ?? "—"}
                  </TableCell>
                  <TableCell className="py-3 align-middle tabular-nums text-muted-foreground">
                    {scadenza(q.validUntil)}
                  </TableCell>
                  <TableCell className="py-3 text-right align-middle tabular-nums font-medium">
                    {formatMoney(q.totalAmount)}
                  </TableCell>
                  <TableCell className="py-3 align-middle">{renderRowAction(q)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <div className="flex shrink-0 items-center justify-between border-t px-4 py-4 text-sm text-muted-foreground">
        <span>{total} preventivi accettati.</span>
        {totalPages > 1 ? (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label="Pagina precedente"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span>
              Pagina {page} di {totalPages}
            </span>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label="Pagina successiva"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
