import Link from "next/link";
import { ListOrdered, Package, PenLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatEur } from "@/lib/format";
import type { QuoteWithLines } from "@/modules/quotes/quote.types";
import { DocumentTotals } from "../../_components/document-totals";
import { EmptyState } from "../../_components/empty-state";
import { SectionCard } from "../../_components/section-card";
import { QuoteEditTrigger } from "./quote-edit-dialog";

/**
 * Card «Fasi»: le righe del preventivo come le legge il cliente — titolo,
 * sottotitolo e deliverable della fase, giornate, importo — e sotto i totali.
 * Si modifica nell'editor; i preventivi legacy dal form classico.
 */
export function QuoteLinesCard({
  quote,
  manage,
  legacy,
}: {
  quote: QuoteWithLines;
  manage: boolean;
  legacy: boolean;
}) {
  const lines = [...quote.lines].sort((a, b) => a.position - b.position);
  const withEffort = lines.some((l) => l.effortDays !== null);

  return (
    <SectionCard
      id="fasi"
      title="Fasi"
      icon={ListOrdered}
      count={lines.length}
      action={
        manage ? (
          legacy ? (
            <QuoteEditTrigger />
          ) : (
            <Button asChild variant="ghost" size="sm">
              <Link href={`/dashboard/preventivi/${quote.id}/editor`}>
                <PenLine className="size-4" />
                Modifica
              </Link>
            </Button>
          )
        ) : null
      }
    >
      {lines.length === 0 ? (
        <EmptyState title="Nessuna fase" hint="Aggiungi le fasi del lavoro dall'editor del preventivo." />
      ) : (
        <div className="space-y-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8 max-sm:hidden">#</TableHead>
                <TableHead>Fase</TableHead>
                {withEffort ? <TableHead className="text-right max-sm:hidden">Giornate</TableHead> : null}
                <TableHead className="text-right">Importo</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((l, i) => (
                <TableRow key={l.id} className="align-top">
                  <TableCell className="py-3 text-muted-foreground tabular-nums max-sm:hidden">{i + 1}</TableCell>
                  <TableCell className="py-3 whitespace-normal">
                    <div className="font-medium">{l.title}</div>
                    {l.subtitle ? <div className="text-muted-foreground">{l.subtitle}</div> : null}
                    {l.deliverable ? (
                      <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Package className="size-3.5 shrink-0" aria-label="Deliverable" />
                        {l.deliverable}
                      </div>
                    ) : null}
                  </TableCell>
                  {withEffort ? (
                    <TableCell className="py-3 text-right tabular-nums max-sm:hidden">
                      {l.effortDays !== null ? l.effortDays.toLocaleString("it-IT") : "—"}
                    </TableCell>
                  ) : null}
                  <TableCell className="py-3 text-right">
                    <div className="font-medium tabular-nums">{formatEur(l.lineTotal)}</div>
                    {l.quantity !== 1 ? (
                      <div className="text-xs text-muted-foreground tabular-nums">
                        {l.quantity.toLocaleString("it-IT")} × {formatEur(l.unitPrice)}
                      </div>
                    ) : null}
                    {l.discountAmount > 0 ? (
                      <div className="text-xs text-muted-foreground tabular-nums">
                        sconto {formatEur(-l.discountAmount)}
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <DocumentTotals totals={quote} currency={quote.currency} />
        </div>
      )}
    </SectionCard>
  );
}
