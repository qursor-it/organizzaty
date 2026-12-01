import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import type { CompanyPaymentRow } from "@/modules/personal-finance/personal-finance.types";

/**
 * Fatture aziendali INCASSATE sul conto aziendale dell'utente (chi le ha
 * emesse è irrilevante), in sola lettura: entrano nel calcolo con la
 * percentuale «aziendale». Tabella su desktop, lista di card su mobile.
 */
export function CompanyInvoicesCard({
  year,
  payments,
  hasCompanyAccount,
}: {
  year: number;
  payments: CompanyPaymentRow[];
  /** Se il conto aziendale non è impostato, nessun incasso può essere individuato. */
  hasCompanyAccount: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Fatture aziendali incassate da te · {year}</CardTitle>
        <CardDescription>
          Incassi delle fatture aziendali accreditati sul tuo conto aziendale.
          Entrano nel calcolo con la percentuale «aziendale».
        </CardDescription>
      </CardHeader>
      <CardContent>
        {payments.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {hasCompanyAccount
              ? `Nessun incasso aziendale sul tuo conto nel ${year}.`
              : "Scegli il tuo conto aziendale nella card Conti per vedere gli incassi."}
          </p>
        ) : (
          <>
            {/* Desktop: tabella. */}
            <div className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Numero</TableHead>
                    <TableHead>Data incasso</TableHead>
                    <TableHead>Cliente</TableHead>
                    <TableHead>Emessa da</TableHead>
                    <TableHead className="text-right">Importo incassato</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payments.map((p) => (
                    <TableRow key={p.paymentId}>
                      <TableCell className="font-medium tabular-nums">
                        {p.invoiceNumber ?? "—"}
                      </TableCell>
                      <TableCell>
                        {formatRome(p.paymentDate, {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                        })}
                      </TableCell>
                      <TableCell className="max-w-[200px] truncate">
                        {p.clientName ?? "—"}
                      </TableCell>
                      <TableCell className="max-w-[160px] truncate">
                        {p.issuedByName ?? "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMoney(p.amount)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {/* Mobile: lista compatta read-only. */}
            <div className="space-y-2 md:hidden">
              {payments.map((p) => (
                <div key={p.paymentId} className="space-y-1 rounded-md border p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 truncate text-sm font-medium">
                      <span className="tabular-nums">{p.invoiceNumber ?? "—"}</span>
                      <span className="text-muted-foreground"> · </span>
                      {p.clientName ?? "—"}
                    </p>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">
                      {formatMoney(p.amount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      {formatRome(p.paymentDate, { day: "2-digit", month: "short" })}
                    </span>
                    <span className="truncate">emessa da {p.issuedByName ?? "—"}</span>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
