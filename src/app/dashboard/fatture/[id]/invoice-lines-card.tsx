import { ListOrdered } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatEur } from "@/lib/format";
import type { InvoiceWithLines } from "@/modules/invoices/invoice.types";
import { DocumentTotals } from "../../_components/document-totals";
import { EmptyState } from "../../_components/empty-state";
import { SectionCard } from "../../_components/section-card";
import { InvoiceEditTrigger } from "./invoice-edit-dialog";

/** Card «Righe»: descrizione, quantità, prezzo e totale, poi i totali fiscali. */
export function InvoiceLinesCard({ invoice, manage }: { invoice: InvoiceWithLines; manage: boolean }) {
  const lines = [...invoice.lines].sort((a, b) => a.position - b.position);
  return (
    <SectionCard
      id="righe"
      title="Righe"
      icon={ListOrdered}
      count={lines.length}
      action={manage ? <InvoiceEditTrigger /> : null}
    >
      {lines.length === 0 ? (
        <EmptyState title="Nessuna riga" hint="Aggiungi le righe dalla modifica della fattura." />
      ) : (
        <div className="space-y-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Descrizione</TableHead>
                <TableHead className="text-right">Qtà</TableHead>
                <TableHead className="text-right max-sm:hidden">Prezzo</TableHead>
                <TableHead className="text-right">Totale</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((l) => (
                <TableRow key={l.id} className="align-top">
                  <TableCell className="py-3 whitespace-normal">
                    <div className="font-medium">{l.title}</div>
                    {l.description ? (
                      <div className="text-muted-foreground">{l.description}</div>
                    ) : null}
                  </TableCell>
                  <TableCell className="py-3 text-right tabular-nums">
                    {l.quantity.toLocaleString("it-IT")}
                  </TableCell>
                  <TableCell className="py-3 text-right text-muted-foreground tabular-nums max-sm:hidden">
                    {formatEur(l.unitPrice)}
                  </TableCell>
                  <TableCell className="py-3 text-right">
                    <div className="font-medium tabular-nums">{formatEur(l.lineTotal)}</div>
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
          <DocumentTotals totals={invoice} currency={invoice.currency} />
        </div>
      )}
    </SectionCard>
  );
}
