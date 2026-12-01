import Link from "next/link";
import { ScrollText } from "lucide-react";
import { EmptyState } from "@/app/dashboard/_components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SOFT_TONE_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import type { PlatformAuditRow } from "@/modules/platform/platform.service";
import { actionLabel, actionTone, formatDateTime } from "./labels";

const HEAD_CLASS = "h-11 font-medium text-muted-foreground";

export function AuditTable({ rows, withOrganization }: { rows: PlatformAuditRow[]; withOrganization: boolean }) {
  if (rows.length === 0) return <EmptyState size="compact" icon={ScrollText} title="Nessuna operazione registrata" />;
  return (
    <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className={HEAD_CLASS}>Quando</TableHead>
          <TableHead className={cn(HEAD_CLASS, "hidden sm:table-cell")}>Chi</TableHead>
          <TableHead className={HEAD_CLASS}>Azione</TableHead>
          {withOrganization ? <TableHead className={cn(HEAD_CLASS, "hidden md:table-cell")}>Azienda</TableHead> : null}
          <TableHead className={HEAD_CLASS}>Motivo</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id} className="border-border/60 hover:bg-muted/20">
            <TableCell className="py-3 align-middle whitespace-nowrap tabular-nums text-muted-foreground">
              {formatDateTime(r.createdAt)}
            </TableCell>
            <TableCell
              className="hidden max-w-48 truncate py-3 align-middle sm:table-cell xl:max-w-56"
              title={r.actorEmail ?? undefined}
            >
              {r.actorEmail ?? "-"}
            </TableCell>
            <TableCell className="py-3 align-middle" title={r.action}>
              <Badge className={cn("border font-normal", SOFT_TONE_CLASS[actionTone(r.action)])}>
                {actionLabel(r.action)}
              </Badge>
            </TableCell>
            {withOrganization ? (
              <TableCell className="hidden py-3 align-middle md:table-cell">
                {r.organizationId ? (
                  <Link
                    className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                    href={`/piattaforma/aziende/${r.organizationId}`}
                    aria-label="Apri la scheda"
                  >
                    Apri
                  </Link>
                ) : (
                  "-"
                )}
              </TableCell>
            ) : null}
            <TableCell className="max-w-40 truncate py-3 align-middle md:max-w-56 xl:max-w-64" title={r.reason ?? undefined}>
              {r.reason ?? "-"}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
