import { redirect } from "next/navigation";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { statusOptions } from "@/lib/status-badge";
import { canReadCandidates, canWriteCandidates } from "@/modules/candidates/candidate.permissions";
import { candidateFullName, listCandidates } from "@/modules/candidates/candidate.service";
import { PageHeader } from "../_components/page-header";
import { CandidateCreateDialog } from "./candidate-create-dialog";
import { CandidateDataTable, type CandidateRowData } from "./candidate-data-table";

const BASE_PATH = "/dashboard/colloqui";

export default async function ColloquiPage({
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

  if (!canReadCandidates(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>Non hai i permessi per vedere i colloqui.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const sp = await searchParams;
  const dir = sp.dir === "asc" || sp.dir === "desc" ? sp.dir : undefined;
  const result = await listCandidates(actor, {
    status: sp.status || undefined,
    search: sp.search,
    page: sp.page,
    pageSize: sp.pageSize,
    sort: sp.sort,
    dir,
  });

  const candidates: CandidateRowData[] = result.items.map((c) => ({
    id: c.id,
    name: candidateFullName(c),
    email: c.email,
    position: c.position,
    status: c.status,
    interviewCount: c.interviewCount,
    nextInterviewAt: c.nextInterviewAt,
    averageScore: c.averageScore,
    ratingCount: c.ratingCount,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Colloqui"
        description={`${result.total} ${result.total === 1 ? "candidato" : "candidati"} · selezione del personale.`}
        actions={canWriteCandidates(actor) ? <CandidateCreateDialog /> : undefined}
      />

      <CandidateDataTable
        candidates={candidates}
        basePath={BASE_PATH}
        searchParams={{ status: sp.status, search: sp.search, sort: sp.sort, dir: sp.dir }}
        sort={sp.sort}
        dir={dir}
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
        search={sp.search ?? ""}
        status={sp.status ?? ""}
        statusOptions={statusOptions("candidate")}
      />
    </div>
  );
}
