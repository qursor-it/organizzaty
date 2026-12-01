import { PageHeader } from "@/app/dashboard/_components/page-header";
import { requirePlatformAdmin } from "@/lib/platform/as-platform";
import { AUDIT_PAGE_SIZE, listPlatformAudit } from "@/modules/platform/platform.service";
import { AuditTable } from "../_components/audit-table";
import { Pager } from "../_components/pager";
import { parsePage } from "../list-query";

export default async function PlatformAuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requirePlatformAdmin();
  const page = parsePage((await searchParams).pagina);
  const { rows, total } = await listPlatformAudit(admin, page);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Registro"
        meta={
          <span className="text-sm text-muted-foreground tabular-nums">
            {total === 1 ? "1 operazione" : `${total} operazioni`}
          </span>
        }
        description="Le operazioni della piattaforma, dalla piu' recente. Il registro si legge e basta."
      />
      <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
        <AuditTable rows={rows} withOrganization />
        <div className="flex justify-end border-t px-4 py-4">
          <Pager
            page={page}
            pageSize={AUDIT_PAGE_SIZE}
            total={total}
            hrefFor={(p) => (p > 1 ? `/piattaforma/registro?pagina=${p}` : "/piattaforma/registro")}
            itemsLabel="operazioni"
          />
        </div>
      </div>
    </div>
  );
}
