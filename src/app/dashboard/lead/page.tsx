import { redirect } from "next/navigation";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { statusOptions } from "@/lib/status-badge";
import { canManageLeads, canReadLeads } from "@/modules/leads/lead.permissions";
import { listLeads } from "@/modules/leads/lead.service";
import { PageHeader } from "../_components/page-header";
import { LeadCreateDialog } from "./lead-create-dialog";
import { LeadDataTable, type LeadRowData } from "./lead-data-table";

const BASE_PATH = "/dashboard/lead";

export default async function LeadPage({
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

  if (!canReadLeads(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>Non hai i permessi per vedere i lead.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const sp = await searchParams;
  const sort = sp.sort;
  const dir = sp.dir === "asc" || sp.dir === "desc" ? sp.dir : undefined;
  const manage = canManageLeads(actor);
  const result = await listLeads(actor, {
    status: sp.status || undefined,
    search: sp.search,
    page: sp.page,
    pageSize: sp.pageSize,
    sort,
    dir,
  });

  const leads: LeadRowData[] = result.items.map((l) => ({
    id: l.id,
    companyName: l.companyName,
    email: l.email ?? "—",
    estimatedValue: l.estimatedValue,
    status: l.status,
    converted: l.convertedClientId != null,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Clienti potenziali"
        description={`${result.total} clienti potenziali · pipeline commerciale.`}
        actions={manage ? <LeadCreateDialog /> : undefined}
      />

      <LeadDataTable
        leads={leads}
        basePath={BASE_PATH}
        searchParams={{ status: sp.status, search: sp.search, sort: sp.sort, dir: sp.dir }}
        sort={sort}
        dir={dir}
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
        search={sp.search ?? ""}
        status={sp.status ?? ""}
        statusOptions={statusOptions("lead", ["won", "lost"])}
      />
    </div>
  );
}
