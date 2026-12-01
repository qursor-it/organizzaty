import { canManageMoney } from "@/modules/money/money.permissions";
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
import { canManageExpenses } from "@/modules/expenses/expense.permissions";
import {
  getExpensesByCategory,
  getExpensesTotal,
  listCategories,
  listExpenses,
  listSuppliers,
} from "@/modules/expenses/expense.service";
import { materializeDueFixedCostExpenses } from "@/modules/fixed-costs/fixed-cost.service";
import { listAccounts } from "@/modules/money/money.service";
import { DataTablePagination } from "../_components/data-table-pagination";
import { CategoryBreakdown } from "../_components/category-breakdown";
import { CategoryManagerDialog } from "../_components/category-manager-dialog";
import { FilterBar, FilterSelect } from "../_components/filter-bar";
import { ExpenseCreateDialog } from "./expense-create-dialog";
import { ExpenseRow } from "./expense-row";
import { formatEur } from "@/lib/format";
import { PageHeader } from "@/app/dashboard/_components/page-header";

const BASE_PATH = "/dashboard/spese";

export default async function SpesePage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; pageSize?: string; categoryId?: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!canManageExpenses(actor)) {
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

  // Query indipendenti in parallelo: riduce la latenza alla più lenta.
  const [expenses, total, categories, accountsRes, suppliers, byCategory] =
    await Promise.all([
      listExpenses(actor, {
        pageSize: sp.pageSize ?? "50",
        page: sp.page,
        categoryId: sp.categoryId || undefined,
      }),
      getExpensesTotal(actor, { categoryId: sp.categoryId || undefined }),
      listCategories(actor),
      canManageMoney(actor) ? listAccounts(actor) : [],
      listSuppliers(actor),
      getExpensesByCategory(actor, {}),
    ]);
  const accounts = accountsRes.map((a) => ({ id: a.id, name: a.name }));
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const categoryColor = new Map(categories.map((c) => [c.id, c.color]));
  const breakdownItems = byCategory.map((row) => ({
    id: row.categoryId ?? "__none__",
    label: row.categoryId
      ? (categoryName.get(row.categoryId) ?? "Categoria eliminata")
      : "Senza categoria",
    color: row.categoryId ? (categoryColor.get(row.categoryId) ?? null) : null,
    amount: row.amount,
  }));
  // Data odierna (timezone Roma) come default del form di creazione.
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome",
  }).format(new Date());

  return (
    <div className="space-y-6">
      <PageHeader
        title="Spese"
        meta={
          <span className="text-xl font-semibold tabular-nums text-destructive">
            {formatEur(total)}
          </span>
        }
        description={`${expenses.total} spese · ogni spesa genera un movimento in uscita.`}
        actions={
          <>
            <CategoryManagerDialog categories={categories} />
            <ExpenseCreateDialog
              categories={categories}
              accounts={accounts}
              suppliers={suppliers}
              defaultDate={today}
            />
          </>
        }
      />

      {breakdownItems.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Ripartizione per categoria</CardTitle>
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
              paramKey="categoryId"
              value={sp.categoryId ?? ""}
              placeholder="Tutte le categorie"
              options={categories.map((c) => ({ value: c.id, label: c.name }))}
              className="h-9 w-full sm:w-64"
              ariaLabel="Filtra per categoria"
            />
          </FilterBar>
        </div>

        {expenses.items.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            Nessuna spesa.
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
                      Descrizione
                    </TableHead>
                    <TableHead className="h-11 w-40 font-medium text-muted-foreground">
                      Fornitore
                    </TableHead>
                    <TableHead className="h-11 w-44 font-medium text-muted-foreground">
                      Categoria
                    </TableHead>
                    <TableHead className="h-11 w-32 text-right font-medium text-muted-foreground">
                      Importo
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {expenses.items.map((e) => (
                    <ExpenseRow
                      key={e.id}
                      expense={e}
                      categories={categories}
                      suppliers={suppliers}
                      accounts={accounts}
                      dateLabel={formatRome(e.expenseDate, {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                      })}
                      categoryLabel={
                        (e.categoryId ? categoryName.get(e.categoryId) : null) ??
                        "Senza categoria"
                      }
                      categoryColor={
                        (e.categoryId ? categoryColor.get(e.categoryId) : null) ?? null
                      }
                      accountLabel={
                        e.paidFromAccountId
                          ? (accountName.get(e.paidFromAccountId) ?? null)
                          : null
                      }
                      variant="table"
                    />
                  ))}
                </TableBody>
              </Table>
            </div>

            {/* Mobile list */}
            <div className="space-y-2 p-4 md:hidden">
              {expenses.items.map((e) => (
                <ExpenseRow
                  key={e.id}
                  expense={e}
                  categories={categories}
                  suppliers={suppliers}
                  accounts={accounts}
                  dateLabel={formatRome(e.expenseDate, {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                  })}
                  categoryLabel={
                    (e.categoryId ? categoryName.get(e.categoryId) : null) ??
                    "Senza categoria"
                  }
                  categoryColor={
                    (e.categoryId ? categoryColor.get(e.categoryId) : null) ?? null
                  }
                  accountLabel={
                    e.paidFromAccountId
                      ? (accountName.get(e.paidFromAccountId) ?? null)
                      : null
                  }
                />
              ))}
            </div>
          </>
        )}

        <div className="flex flex-col gap-3 border-t px-4 py-4 md:flex-row md:items-center md:justify-end">
          <DataTablePagination
            page={expenses.page}
            pageSize={expenses.pageSize}
            total={expenses.total}
            basePath={BASE_PATH}
            searchParams={{ categoryId: sp.categoryId, pageSize: sp.pageSize }}
          />
        </div>
      </div>
    </div>
  );
}
