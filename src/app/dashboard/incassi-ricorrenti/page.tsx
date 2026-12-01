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
import { statusLabel, statusOptions } from "@/lib/status-badge";
import { listClientOptions } from "@/modules/clients/client.service";
import {
  monthlyAmount,
  nextOccurrence,
} from "@/modules/recurring-incomes/recurring-income.calc";
import { canManageRecurringIncomes } from "@/modules/recurring-incomes/recurring-income.permissions";
import {
  getRecurringIncomesMonthlyTotal,
  listRecurringIncomes,
} from "@/modules/recurring-incomes/recurring-income.service";
import { DataTablePagination } from "../_components/data-table-pagination";
import { FilterBar, FilterSelect } from "../_components/filter-bar";
import { RecurringIncomeCreateDialog } from "./recurring-income-create-dialog";
import { RecurringIncomeRow, type EditableRecurringIncome } from "./recurring-income-row";
import { formatEur } from "@/lib/format";
import { PageHeader } from "@/app/dashboard/_components/page-header";

const BASE_PATH = "/dashboard/incassi-ricorrenti";
const FREQUENCIES = statusOptions("frequency");

function dateInputValue(date: Date | null): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

export default async function IncassiRicorrentiPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    pageSize?: string;
    frequency?: string;
    activeOnly?: string;
    clientId?: string;
  }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!canManageRecurringIncomes(actor)) {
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

  const [incomes, totalMonthly, clients] = await Promise.all([
    listRecurringIncomes(actor, {
      pageSize: sp.pageSize ?? "20",
      page: sp.page,
      frequency: sp.frequency || undefined,
      activeOnly: sp.activeOnly || undefined,
      clientId: sp.clientId || undefined,
    }),
    getRecurringIncomesMonthlyTotal(actor),
    listClientOptions(actor),
  ]);
  const clientName = new Map(clients.map((c) => [c.id, c.name]));

  const editableIncomes: EditableRecurringIncome[] = incomes.items.map((i) => {
    const next = i.isActive ? nextOccurrence(i) : null;
    return {
      id: i.id,
      name: i.name,
      description: i.description,
      amount: i.amount,
      frequency: i.frequency,
      clientId: i.clientId,
      clientLabel: i.clientId ? (clientName.get(i.clientId) ?? null) : null,
      startDate: dateInputValue(i.startDate),
      endDate: dateInputValue(i.endDate),
      isActive: i.isActive,
      notes: i.notes,
      frequencyLabel: statusLabel("frequency", i.frequency),
      nextLabel: next
        ? formatRome(next, { day: "2-digit", month: "long", year: "numeric" })
        : "-",
      monthlyAmountLabel: formatEur(monthlyAmount(i.amount, i.frequency)),
    };
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Incassi ricorrenti"
        description={
          <>
            {incomes.total} voci · stima mensile attiva {formatEur(totalMonthly)}
          </>
        }
        actions={
          <>
            <RecurringIncomeCreateDialog clients={clients} />
          </>
        }
      />

      <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
        <div className="flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <FilterBar className="flex-1">
            <FilterSelect
              paramKey="frequency"
              value={sp.frequency ?? ""}
              placeholder="Tutte le frequenze"
              options={FREQUENCIES}
              className="h-9 w-full sm:w-56"
              ariaLabel="Filtra per frequenza"
            />
            <FilterSelect
              paramKey="activeOnly"
              value={sp.activeOnly ?? ""}
              placeholder="Attivi e inattivi"
              options={[{ value: "true", label: "Solo attivi" }]}
              className="h-9 w-full sm:w-48"
              ariaLabel="Filtra per stato"
            />
            <FilterSelect
              paramKey="clientId"
              value={sp.clientId ?? ""}
              placeholder="Tutti i clienti"
              options={clients.map((c) => ({ value: c.id, label: c.name }))}
              className="h-9 w-full sm:w-56"
              ariaLabel="Filtra per cliente"
            />
          </FilterBar>
        </div>

        {editableIncomes.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            Nessun incasso ricorrente.
          </p>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block">
              <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="h-11 font-medium text-muted-foreground">
                      Nome
                    </TableHead>
                    <TableHead className="h-11 w-36 font-medium text-muted-foreground">
                      Frequenza
                    </TableHead>
                    <TableHead className="h-11 w-32 text-right font-medium text-muted-foreground">
                      Importo
                    </TableHead>
                    <TableHead className="h-11 w-36 text-right font-medium text-muted-foreground">
                      Stima mensile
                    </TableHead>
                    <TableHead className="h-11 w-40 font-medium text-muted-foreground">
                      Prossima
                    </TableHead>
                    <TableHead className="h-11 w-28 font-medium text-muted-foreground">
                      Stato
                    </TableHead>
                    <TableHead className="h-11 w-16" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {editableIncomes.map((income) => (
                    <RecurringIncomeRow key={income.id} income={income} clients={clients} variant="table" />
                  ))}
                </TableBody>
              </Table>
            </div>

            {/* Mobile list */}
            <div className="space-y-2 p-4 md:hidden">
              {editableIncomes.map((income) => (
                <RecurringIncomeRow key={income.id} income={income} clients={clients} />
              ))}
            </div>
          </>
        )}

        <div className="flex flex-col gap-3 border-t px-4 py-4 md:flex-row md:items-center md:justify-end">
          <DataTablePagination
            page={incomes.page}
            pageSize={incomes.pageSize}
            total={incomes.total}
            basePath={BASE_PATH}
            searchParams={{
              frequency: sp.frequency,
              activeOnly: sp.activeOnly,
              clientId: sp.clientId,
              pageSize: sp.pageSize,
            }}
          />
        </div>
      </div>
    </div>
  );
}
