import { redirect } from "next/navigation";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { statusOptions } from "@/lib/status-badge";
import { listClientOptions } from "@/modules/clients/client.service";
import { canManageProjects, canReadProjects } from "@/modules/projects/project.permissions";
import { listProjects } from "@/modules/projects/project.service";
import { PageHeader } from "../_components/page-header";
import { ProjectCreateDialog } from "./project-create-dialog";
import { ProjectDataTable, type ProjectRowData } from "./project-data-table";

const BASE_PATH = "/dashboard/progetti";

export default async function ProgettiPage({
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

  if (!canReadProjects(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>Non hai i permessi per vedere i progetti.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const sp = await searchParams;
  const manage = canManageProjects(actor);
  const sort = sp.sort;
  const dir = sp.dir === "asc" || sp.dir === "desc" ? sp.dir : undefined;
  // Query indipendenti in parallelo: riduce la latenza alla più lenta.
  const [result, clientsRes] = await Promise.all([
    listProjects(actor, {
      status: sp.status || undefined,
      search: sp.search,
      page: sp.page,
      pageSize: sp.pageSize,
      sort,
      dir,
    }),
    manage ? listClientOptions(actor) : null,
  ]);
  const clients = clientsRes ?? [];

  const projects: ProjectRowData[] = result.items.map((p) => ({
    id: p.id,
    name: p.name,
    clientName: p.clientName ?? "—",
    budgetAmount: p.budgetAmount,
    estimatedHours: p.estimatedHours,
    actualHours: p.actualHours,
    status: p.status,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Progetti"
        description={`${result.total} progetti.`}
        actions={
          <>
            {manage ? <ProjectCreateDialog clients={clients} /> : null}
          </>
        }
      />

      <ProjectDataTable
        projects={projects}
        basePath={BASE_PATH}
        searchParams={{ status: sp.status, search: sp.search, sort: sp.sort, dir: sp.dir }}
        sort={sort}
        dir={dir}
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
        search={sp.search ?? ""}
        status={sp.status ?? ""}
        statusOptions={statusOptions("project")}
      />
    </div>
  );
}
