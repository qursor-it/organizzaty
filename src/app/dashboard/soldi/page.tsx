import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowDownLeft, ArrowUpRight, Scale, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getCurrentUser } from "@/lib/auth";
import { formatMoney } from "@/lib/money";
import { canManageMoney } from "@/modules/money/money.permissions";
import {
  getMovementsTotals,
  listAccounts,
  listMovements,
} from "@/modules/money/money.service";
import { ConfirmDeleteButton } from "../_components/confirm-delete-button";
import { DataTablePagination } from "../_components/data-table-pagination";
import { FilterBar, FilterSearchInput, FilterSelect } from "../_components/filter-bar";
import { MetricCard } from "../_components/metric-card";
import { PageHeader } from "../_components/page-header";
import { AccountsGrid } from "./accounts-grid";
import { deleteMovementAction } from "./actions";
import { CreateAccountDialog, CreateMovementDialog } from "./money-forms";
import { formatRome } from "@/lib/datetime";

const BASE_PATH = "/dashboard/soldi";

function movementSource(m: {
  paymentId: string | null;
  expenseId: string | null;
}): string {
  if (m.paymentId) return "Pagamento";
  if (m.expenseId) return "Spesa";
  return "Manuale";
}

export default async function SoldiPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    pageSize?: string;
    accountId?: string;
    search?: string;
  }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!canManageMoney(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>I soldi sono riservati a owner/admin.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const sp = await searchParams;
  const filtri = {
    accountId: sp.accountId || undefined,
    search: sp.search || undefined,
  };

  // Query indipendenti in parallelo: riduce la latenza alla più lenta.
  const [accounts, movements, movementsTotals] = await Promise.all([
    listAccounts(actor),
    listMovements(actor, { ...filtri, page: sp.page, pageSize: sp.pageSize ?? "20" }),
    getMovementsTotals(actor, filtri),
  ]);
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));
  const totalBalance = accounts.reduce((s, a) => s + a.balance, 0);
  const attivi = accounts.filter((a) => a.isActive).length;
  const netto = movementsTotals.income - movementsTotals.expense;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Conti & Movimenti"
        description="Saldi dei conti e storico dei movimenti di cassa."
        actions={
          <>
            <CreateAccountDialog />
            <CreateMovementDialog
              accounts={accounts.map((a) => ({ id: a.id, name: a.name }))}
            />
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          icon={Wallet}
          label="Saldo complessivo"
          value={formatMoney(totalBalance)}
          hint={`${attivi} cont${attivi === 1 ? "o attivo" : "i attivi"} su ${accounts.length}`}
        />
        <MetricCard
          icon={ArrowDownLeft}
          label="Entrate"
          value={formatMoney(movementsTotals.income)}
          hint={filtri.accountId || filtri.search ? "Sui movimenti filtrati" : "Su tutti i movimenti"}
        />
        <MetricCard
          icon={ArrowUpRight}
          label="Uscite"
          value={formatMoney(movementsTotals.expense)}
          hint={filtri.accountId || filtri.search ? "Sui movimenti filtrati" : "Su tutti i movimenti"}
        />
        <MetricCard
          icon={Scale}
          label="Saldo netto"
          value={formatMoney(netto)}
          hint="Entrate meno uscite"
        />
      </div>

      {/* ── Conti ── */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-sm font-medium">Conti</h2>
          <span className="text-xs text-muted-foreground">
            Apri un conto per vederne l&apos;estratto
          </span>
        </div>
        {accounts.length === 0 ? (
          <p className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">
            Nessun conto. Crea il primo conto per iniziare a tracciare i soldi.
          </p>
        ) : (
          <AccountsGrid accounts={accounts} />
        )}
      </section>

      {/* ── Movimenti ── */}
      <section className="space-y-3">
        <h2 className="text-sm font-medium">
          Tutti i movimenti
          <span className="ml-1.5 text-muted-foreground">({movements.total})</span>
        </h2>

        <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
          <div className="flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-center">
            <FilterBar className="flex-1">
              <FilterSearchInput
                paramKey="search"
                value={sp.search ?? ""}
                placeholder="Cerca in causale e note…"
                aria-label="Cerca movimenti"
                className="h-9 w-full sm:w-64"
              />
              <FilterSelect
                paramKey="accountId"
                value={sp.accountId ?? ""}
                placeholder="Tutti i conti"
                options={accounts.map((a) => ({ value: a.id, label: a.name }))}
                className="h-9 w-full sm:w-56"
                ariaLabel="Filtra per conto"
              />
            </FilterBar>
          </div>

          {movements.items.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">
              Nessun movimento.
            </p>
          ) : (
            <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-11 w-32 font-medium text-muted-foreground">
                    Data
                  </TableHead>
                  <TableHead className="h-11 font-medium text-muted-foreground">
                    Da → A
                  </TableHead>
                  <TableHead className="h-11 w-32 text-right font-medium text-muted-foreground">
                    Importo
                  </TableHead>
                  <TableHead className="h-11 w-52 font-medium text-muted-foreground">
                    Causale
                  </TableHead>
                  <TableHead className="h-11 w-32 font-medium text-muted-foreground">
                    Tipo
                  </TableHead>
                  <TableHead className="h-11 w-16" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {movements.items.map((m) => (
                  <TableRow key={m.id} className="border-border/60 hover:bg-muted/20">
                    <TableCell className="py-3 align-middle text-muted-foreground">
                      {formatRome(m.movementDate, { day: "2-digit", month: "2-digit", year: "numeric" })}
                    </TableCell>
                    <TableCell className="py-3 align-middle">
                      <span className="text-sm">
                        {/* Un id presente ma assente dalla mappa (solo conti
                            aziendali: listAccounts filtra i personali) è un
                            conto personale — i movimenti senza nessun lato
                            aziendale non arrivano nemmeno qui (money.repository). */}
                        <span className="font-medium">
                          {m.fromAccountId
                            ? (accountName.get(m.fromAccountId) ?? "Conto personale")
                            : (m.clientName ?? "Esterno")}
                        </span>
                        {" → "}
                        <span className="font-medium">
                          {m.toAccountId
                            ? (accountName.get(m.toAccountId) ?? "Conto personale")
                            : (m.clientName ?? "Esterno")}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="py-3 text-right align-middle font-semibold tabular-nums">
                      {formatMoney(m.amount)}
                    </TableCell>
                    <TableCell className="max-w-50 truncate py-3 align-middle text-muted-foreground">
                      {m.reason ?? "—"}
                    </TableCell>
                    <TableCell className="py-3 align-middle">
                      {/* Con una fattura collegata il tipo è già implicito:
                          meglio il numero della fattura, che porta al documento. */}
                      {m.invoice ? (
                        <Badge
                          asChild
                          variant="secondary"
                          className="underline-offset-2 hover:underline"
                        >
                          <Link href={`/dashboard/fatture/${m.invoice.id}`}>
                            Fattura {m.invoice.number}
                          </Link>
                        </Badge>
                      ) : (
                        <Badge
                          variant={m.paymentId || m.expenseId ? "secondary" : "outline"}
                        >
                          {movementSource(m)}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="py-3 align-middle">
                      <ConfirmDeleteButton
                        id={m.id}
                        action={deleteMovementAction}
                        title={`Eliminare il movimento di ${formatMoney(m.amount)}?`}
                        description="Il saldo dei conti coinvolti verrà ricalcolato di conseguenza, escludendo questo movimento."
                        success="Movimento eliminato"
                        iconOnly
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          <div className="flex flex-col gap-3 border-t px-4 py-4 md:flex-row md:items-center md:justify-end">
            <DataTablePagination
              page={movements.page}
              pageSize={movements.pageSize}
              total={movements.total}
              basePath={BASE_PATH}
              searchParams={{
                accountId: sp.accountId,
                search: sp.search,
                pageSize: sp.pageSize,
              }}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
