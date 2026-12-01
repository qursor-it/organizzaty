import { redirect } from "next/navigation";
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
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getCurrentUser } from "@/lib/auth";
import { formatRome } from "@/lib/datetime";
import { statusLabel, statusOptions } from "@/lib/status-badge";
import { canManageExpenses } from "@/modules/expenses/expense.permissions";
import {
  getPendingExpensesForFixedCosts,
  listCategories,
} from "@/modules/expenses/expense.service";
import {
  monthlyAmount,
  nextOccurrence,
} from "@/modules/fixed-costs/fixed-cost.calc";
import { canManageFixedCosts } from "@/modules/fixed-costs/fixed-cost.permissions";
import {
  getFixedCostsByCategoryMonthly,
  getFixedCostsMonthlyTotal,
  listFixedCosts,
  materializeDueFixedCostExpenses,
} from "@/modules/fixed-costs/fixed-cost.service";
import { canManageMoney } from "@/modules/money/money.permissions";
import { listAccounts } from "@/modules/money/money.service";
import { FixedCostCreateDialog } from "./fixed-cost-create-dialog";
import {
  FixedCostDesktopRow,
  FixedCostMobileCard,
  type EditableFixedCost,
} from "./fixed-cost-edit-dialog";
import { CategoryBreakdown } from "../_components/category-breakdown";
import { CategoryManagerDialog } from "../_components/category-manager-dialog";
import { DataTablePagination } from "../_components/data-table-pagination";
import { FilterBar, FilterSelect } from "../_components/filter-bar";
import { formatEur } from "@/lib/format";
import { PageHeader } from "@/app/dashboard/_components/page-header";

const BASE_PATH = "/dashboard/costi-fissi";
const FREQUENCIES = statusOptions("frequency");

function formatDate(date: Date): string {
  return formatRome(date, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function dateInputValue(date: Date | null): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

export default async function CostiFissiPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    pageSize?: string;
    frequency?: string;
    categoryId?: string;
    activeOnly?: string;
  }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!canManageFixedCosts(actor)) {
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
  await materializeDueFixedCostExpenses(actor);
  const canExpenses = canManageExpenses(actor);
  const canMoney = canManageMoney(actor);
  const [costs, totalMonthly, categories, accountsRes, byCategory] = await Promise.all([
    listFixedCosts(actor, {
      pageSize: sp.pageSize ?? "20",
      page: sp.page,
      frequency: sp.frequency || undefined,
      categoryId: sp.categoryId || undefined,
      activeOnly: sp.activeOnly || undefined,
    }),
    getFixedCostsMonthlyTotal(actor),
    canExpenses ? listCategories(actor) : Promise.resolve([]),
    canMoney ? listAccounts(actor) : Promise.resolve([]),
    getFixedCostsByCategoryMonthly(actor),
  ]);
  const pendingExpenses = canExpenses
    ? await getPendingExpensesForFixedCosts(actor, costs.items.map((c) => c.id))
    : [];
  const accounts = accountsRes.map((a) => ({ id: a.id, name: a.name }));
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const accountNameById = new Map(accounts.map((a) => [a.id, a.name]));
  const breakdownItems = byCategory.map((row) => ({
    id: row.categoryId ?? "__none__",
    label: row.categoryId
      ? (categoryById.get(row.categoryId)?.name ?? "Categoria eliminata")
      : "Senza categoria",
    color: row.categoryId ? (categoryById.get(row.categoryId)?.color ?? null) : null,
    amount: row.amount,
  }));
  // La prima (più vecchia) per ogni costo è la prossima da pagare; il resto conta.
  const pendingByCostId = new Map<string, typeof pendingExpenses>();
  for (const expense of pendingExpenses) {
    if (!expense.fixedCostId) continue;
    const list = pendingByCostId.get(expense.fixedCostId) ?? [];
    list.push(expense);
    pendingByCostId.set(expense.fixedCostId, list);
  }

  const editableCosts: EditableFixedCost[] = costs.items.map((cost) => {
    const next = cost.isActive ? nextOccurrence(cost) : null;
    const category = cost.categoryId ? categoryById.get(cost.categoryId) : null;
    const pending = pendingByCostId.get(cost.id) ?? [];
    const [oldestPending] = pending;

    return {
      id: cost.id,
      name: cost.name,
      description: cost.description,
      amount: cost.amount,
      frequency: cost.frequency,
      categoryId: cost.categoryId,
      categoryLabel: category?.name ?? null,
      categoryColor: category?.color ?? null,
      supplierName: cost.supplierName,
      startDate: dateInputValue(cost.startDate),
      endDate: dateInputValue(cost.endDate),
      isActive: cost.isActive,
      autoCreateExpense: cost.autoCreateExpense,
      paidFromAccountId: cost.paidFromAccountId,
      accountLabel: cost.paidFromAccountId
        ? (accountNameById.get(cost.paidFromAccountId) ?? null)
        : null,
      notes: cost.notes,
      frequencyLabel: statusLabel("frequency", cost.frequency),
      nextLabel: next ? formatDate(next) : "-",
      monthlyAmountLabel: formatEur(monthlyAmount(cost.amount, cost.frequency)),
      pendingCount: pending.length,
      pendingExpense: oldestPending
        ? {
            id: oldestPending.id,
            amount: oldestPending.amount,
            dateLabel: formatDate(oldestPending.expenseDate),
          }
        : null,
    };
  });

  return (
    <div className="space-y-6">
      {/* Le azioni di PageHeader vanno a capo: su telefono i tre bottoni
          affiancati sforavano di una decina di pixel, allargando il viewport
          e con esso i modal a tutta larghezza. */}
      <PageHeader
        title="Spese ricorrenti"
        description={
          <>
            {costs.total} voci · stima mensile attiva {formatEur(totalMonthly)}
          </>
        }
        actions={
          <>
            {canExpenses ? <CategoryManagerDialog categories={categories} /> : null}
            <FixedCostCreateDialog categories={categories} accounts={accounts} />
          </>
        }
      />

      {breakdownItems.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Ripartizione per categoria</CardTitle>
            <CardDescription>Stima mensile dei costi attivi.</CardDescription>
          </CardHeader>
          <CardContent>
            <CategoryBreakdown items={breakdownItems} />
          </CardContent>
        </Card>
      ) : null}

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
            {canExpenses ? (
              <FilterSelect
                paramKey="categoryId"
                value={sp.categoryId ?? ""}
                placeholder="Tutte le categorie"
                options={categories.map((c) => ({ value: c.id, label: c.name }))}
                className="h-9 w-full sm:w-56"
                ariaLabel="Filtra per categoria"
              />
            ) : null}
            <FilterSelect
              paramKey="activeOnly"
              value={sp.activeOnly ?? ""}
              placeholder="Attivi e inattivi"
              options={[{ value: "true", label: "Solo attivi" }]}
              className="h-9 w-full sm:w-48"
              ariaLabel="Filtra per stato"
            />
          </FilterBar>
        </div>

        {costs.items.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            Nessuna spesa ricorrente.
          </p>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block">
              <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="h-11 font-medium text-muted-foreground">Nome</TableHead>
                    <TableHead className="h-11 font-medium text-muted-foreground">Categoria</TableHead>
                    <TableHead className="h-11 w-32 font-medium text-muted-foreground">Frequenza</TableHead>
                    <TableHead className="h-11 font-medium text-muted-foreground">Conto</TableHead>
                    <TableHead className="h-11 w-28 text-right font-medium text-muted-foreground">Importo</TableHead>
                    <TableHead className="h-11 w-32 text-right font-medium text-muted-foreground">
                      Stima mensile
                    </TableHead>
                    <TableHead className="h-11 w-32 font-medium text-muted-foreground">Prossima</TableHead>
                    <TableHead className="h-11 w-20 font-medium text-muted-foreground">Auto</TableHead>
                    <TableHead className="h-11 w-24 font-medium text-muted-foreground">Stato</TableHead>
                    <TableHead className="h-11 w-28" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {editableCosts.map((cost) => (
                    <FixedCostDesktopRow
                      key={cost.id}
                      cost={cost}
                      categories={categories}
                      accounts={accounts}
                    />
                  ))}
                </TableBody>
              </Table>
            </div>

            {/* Mobile list */}
            <div className="space-y-2 p-4 md:hidden">
              {editableCosts.map((cost) => (
                <FixedCostMobileCard
                  key={cost.id}
                  cost={cost}
                  categories={categories}
                  accounts={accounts}
                />
              ))}
            </div>
          </>
        )}

        <div className="flex flex-col gap-3 border-t px-4 py-4 md:flex-row md:items-center md:justify-end">
          <DataTablePagination
            page={costs.page}
            pageSize={costs.pageSize}
            total={costs.total}
            basePath={BASE_PATH}
            searchParams={{
              frequency: sp.frequency,
              categoryId: sp.categoryId,
              activeOnly: sp.activeOnly,
              pageSize: sp.pageSize,
            }}
          />
        </div>
      </div>
    </div>
  );
}
