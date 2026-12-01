import { redirect } from "next/navigation";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { formatEur } from "@/lib/format";
import { statusOptions, TONE_FG_CLASS } from "@/lib/status-badge";
import { listClientOptions } from "@/modules/clients/client.service";
import { canManageInvoices, canReadInvoices } from "@/modules/invoices/invoice.permissions";
import { getInvoicesSummary, listInvoices } from "@/modules/invoices/invoice.service";
import { getDefaultTaxRateForIssuer, getSettings } from "@/modules/settings/settings.service";
import { canListUsers } from "@/modules/users/user.permissions";
import { listUsers } from "@/modules/users/user.service";
import { PageHeader } from "../_components/page-header";
import { InvoiceCreateDialog } from "./invoice-create-dialog";
import { InvoiceDataTable, type InvoiceRowData } from "./invoice-data-table";
import { cn } from "@/lib/utils";

const BASE_PATH = "/dashboard/fatture";

export default async function FatturePage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    search?: string;
    clientId?: string;
    page?: string;
    pageSize?: string;
    sort?: string;
    dir?: string;
  }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!canReadInvoices(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>Le fatture sono riservate a owner/admin.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const sp = await searchParams;
  const manage = canManageInvoices(actor);
  const sort = sp.sort;
  const dir = sp.dir === "asc" || sp.dir === "desc" ? sp.dir : undefined;
  // Filtro cliente: è il link "Tutte →" della card Fatture nella scheda
  // cliente. Vale anche per il riepilogo, altrimenti l'intestazione
  // racconterebbe l'archivio intero sopra una lista di un solo cliente.
  const clientId = sp.clientId || undefined;
  // Query indipendenti in parallelo: riduce la latenza alla più lenta.
  const [result, summary, clientsRes, usersRes, defaultTaxRate, settings] = await Promise.all([
    listInvoices(actor, {
      status: sp.status || undefined,
      search: sp.search,
      clientId,
      page: sp.page,
      pageSize: sp.pageSize,
      sort,
      dir,
    }),
    getInvoicesSummary(actor, {
      status: sp.status || undefined,
      search: sp.search,
      clientId,
    }),
    listClientOptions(actor),
    canListUsers(actor) ? listUsers(actor) : null,
    getDefaultTaxRateForIssuer(actor.id),
    getSettings(),
  ]);
  const clients = clientsRes;
  const users =
    usersRes
      ?.filter((u) => u.id !== actor.id)
      .map((u) => ({ id: u.id, name: u.name })) ?? [];
  const clientName = new Map(clients.map((c) => [c.id, c.name]));

  const invoices: InvoiceRowData[] = result.items.map((inv) => ({
    id: inv.id,
    number: inv.number,
    clientName: clientName.get(inv.clientId) ?? "—",
    totalAmount: inv.totalAmount,
    paidAmount: inv.paidAmount,
    dueDate: inv.dueDate ? inv.dueDate.toISOString() : null,
    status: inv.status,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fatture"
        description={
          <>
            <span className="font-semibold tabular-nums text-foreground">
              {formatEur(summary.totalAmount)}
            </span>{" "}
            · {result.total} fatture · incassato{" "}
            <span className={cn("tabular-nums font-medium", TONE_FG_CLASS.success)}>
              {formatEur(summary.paidAmount)}
            </span>{" "}
            · da incassare{" "}
            <span className={cn("tabular-nums font-medium", TONE_FG_CLASS.warning)}>
              {formatEur(summary.dueAmount)}
            </span>
            <span className="block text-xs">Registrazione manuale (no PDF/SDI).</span>
          </>
        }
        actions={
          manage ? (
            <InvoiceCreateDialog
              clients={clients}
              users={users}
              currentUserName={actor.name}
              defaultTaxRate={defaultTaxRate}
              invoicingMode={settings.invoicingMode}
            />
          ) : undefined
        }
      />

      <InvoiceDataTable
        invoices={invoices}
        basePath={BASE_PATH}
        searchParams={{
          status: sp.status,
          search: sp.search,
          clientId: sp.clientId,
          sort: sp.sort,
          dir: sp.dir,
        }}
        sort={sort}
        dir={dir}
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
        search={sp.search ?? ""}
        status={sp.status ?? ""}
        statusOptions={statusOptions("invoice")}
        clientId={sp.clientId ?? ""}
        clientOptions={clients.map((c) => ({ value: c.id, label: c.name }))}
        canDuplicate={manage}
      />
    </div>
  );
}
