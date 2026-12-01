import { redirect } from "next/navigation";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { statusOptions } from "@/lib/status-badge";
import { canManageClients, canReadClients } from "@/modules/clients/client.permissions";
import { listClients, listClientsWithRevenues } from "@/modules/clients/client.service";
import { PageHeader } from "../_components/page-header";
import { ClientCreateDialog } from "./client-create-dialog";
import { ClientDataTable, type ClientRowData } from "./client-data-table";

const BASE_PATH = "/dashboard/clienti";

export default async function ClientiPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    search?: string;
    page?: string;
    pageSize?: string;
    sort?: string;
    dir?: string;
  }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!canReadClients(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>Non hai i permessi per vedere i clienti.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const sp = await searchParams;
  const sort = sp.sort;
  const dir = sp.dir === "asc" || sp.dir === "desc" ? sp.dir : undefined;
  const manage = canManageClients(actor);
  const queryParams = {
    status: sp.status || undefined,
    search: sp.search,
    page: sp.page,
    pageSize: sp.pageSize,
    sort,
    dir,
  };

  const { revenues, ...result } = manage
    ? await listClientsWithRevenues(actor, queryParams)
    : { ...(await listClients(actor, queryParams)), revenues: {} as Record<string, number> };

  const clients: ClientRowData[] = result.items.map((c) => ({
    id: c.id,
    name: c.name,
    emailOrVat: c.primaryEmail ?? c.vatNumber ?? "—",
    city: c.city ?? "—",
    status: c.status,
    revenue: revenues[c.id],
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Clienti"
        description={`${result.total} clienti. Anagrafica clienti attivi e storici.`}
        actions={
          <>
            {manage ? <ClientCreateDialog /> : null}
          </>
        }
      />

      <ClientDataTable
        clients={clients}
        showRevenue={manage}
        basePath={BASE_PATH}
        searchParams={{ status: sp.status, search: sp.search, sort: sp.sort, dir: sp.dir }}
        sort={sort}
        dir={dir}
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
        search={sp.search ?? ""}
        status={sp.status ?? ""}
        statusOptions={statusOptions("client")}
      />
    </div>
  );
}
