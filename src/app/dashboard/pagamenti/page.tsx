import { canManageMoney } from "@/modules/money/money.permissions";
import { redirect } from "next/navigation";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getCurrentUser } from "@/lib/auth";
import { formatRome } from "@/lib/datetime";
import { statusLabel, TONE_FG_CLASS } from "@/lib/status-badge";
import { listClientOptions } from "@/modules/clients/client.service";
import { listAccounts } from "@/modules/money/money.service";
import { canManagePayments } from "@/modules/payments/payment.permissions";
import { getPaymentsTotal, listPayments } from "@/modules/payments/payment.service";
import type { PaymentData } from "@/modules/payments/payment.types";
import { DataTablePagination } from "../_components/data-table-pagination";
import { FilterBar, FilterSelect } from "../_components/filter-bar";
import { PaymentCreateDialog } from "./payment-create-dialog";
import { PaymentRow } from "./payment-row";
import { formatEur } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/app/dashboard/_components/page-header";

const BASE_PATH = "/dashboard/pagamenti";

/** Data incasso (se ricevuto) o data attesa, formattata per Roma. */
function formatPaymentDate(p: PaymentData): string {
  const date = p.paymentDate ?? p.expectedDate;
  if (!date) return "—";
  const label = formatRome(date, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  return p.paymentDate ? label : `atteso ${label}`;
}

export default async function PagamentiPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; pageSize?: string; clientId?: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!canManagePayments(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>Riservato a owner/admin.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const sp = await searchParams;

  // Query indipendenti in parallelo: riduce la latenza alla più lenta.
  const [payments, total, clientsRes, accountsRes] = await Promise.all([
    listPayments(actor, {
      pageSize: sp.pageSize ?? "50",
      page: sp.page,
      clientId: sp.clientId || undefined,
    }),
    getPaymentsTotal(actor, { clientId: sp.clientId || undefined }),
    listClientOptions(actor),
    // I conti li vede chi gestisce i soldi (modulo spento o senza permesso: nessuna scelta del conto).
    canManageMoney(actor) ? listAccounts(actor) : [],
  ]);
  const clients = clientsRes;
  const accounts = accountsRes.map((a) => ({ id: a.id, name: a.name }));
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome",
  }).format(new Date());

  return (
    <div className="space-y-6">
      <PageHeader
        title="Incassi"
        meta={
          <span className={cn("text-xl font-semibold tabular-nums", TONE_FG_CLASS.success)}>
            {formatEur(total)}
          </span>
        }
        description={`${payments.total} incassi · ogni incasso genera un movimento in entrata.`}
        actions={
          <>
            <PaymentCreateDialog
              clients={clients}
              accounts={accounts}
              defaultDate={today}
            />
          </>
        }
      />

      <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
        <div className="flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <FilterBar className="flex-1">
            <FilterSelect
              paramKey="clientId"
              value={sp.clientId ?? ""}
              placeholder="Tutti i clienti"
              options={clients.map((c) => ({ value: c.id, label: c.name }))}
              className="h-9 w-full sm:w-64"
              ariaLabel="Filtra per cliente"
            />
          </FilterBar>
        </div>

        {payments.items.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            Nessun incasso.
          </p>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block">
              <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="h-11 w-32 font-medium text-muted-foreground">
                      Data
                    </TableHead>
                    <TableHead className="h-11 font-medium text-muted-foreground">
                      Cliente
                    </TableHead>
                    <TableHead className="h-11 w-32 text-right font-medium text-muted-foreground">
                      Importo
                    </TableHead>
                    <TableHead className="h-11 w-36 font-medium text-muted-foreground">
                      Metodo
                    </TableHead>
                    <TableHead className="h-11 w-40 font-medium text-muted-foreground">
                      Conto
                    </TableHead>
                    <TableHead className="h-11 w-48 font-medium text-muted-foreground">
                      Note
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payments.items.map((p) => (
                    <PaymentRow
                      key={p.id}
                      payment={p}
                      clients={clients}
                      dateLabel={formatPaymentDate(p)}
                      methodLabel={statusLabel("paymentMethod", p.method)}
                      variant="table"
                    />
                  ))}
                </TableBody>
              </Table>
            </div>

            {/* Mobile list */}
            <div className="space-y-2 p-4 md:hidden">
              {payments.items.map((p) => (
                <PaymentRow
                  key={p.id}
                  payment={p}
                  clients={clients}
                  dateLabel={formatPaymentDate(p)}
                  methodLabel={statusLabel("paymentMethod", p.method)}
                />
              ))}
            </div>
          </>
        )}

        <div className="flex flex-col gap-3 border-t px-4 py-4 md:flex-row md:items-center md:justify-end">
          <DataTablePagination
            page={payments.page}
            pageSize={payments.pageSize}
            total={payments.total}
            basePath={BASE_PATH}
            searchParams={{ clientId: sp.clientId, pageSize: sp.pageSize }}
          />
        </div>
      </div>
    </div>
  );
}
