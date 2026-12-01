import Link from "next/link";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatRome } from "@/lib/datetime";
import { LinkTableRow } from "../_components/link-table-row";
import { StatusBadge } from "@/lib/status-badge";
import type { LeadData } from "@/modules/leads/lead.types";

/** Card "Lead recenti": tabella compatta degli ultimi lead acquisiti,
 * affiancata a "Preventivi inviati" sotto il flusso lead. */
export function RecentLeadsCard({
  leads,
  className,
}: {
  leads: Pick<LeadData, "id" | "companyName" | "status" | "createdAt">[];
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">Lead recenti</CardTitle>
        <Link
          href="/dashboard/lead"
          className="text-sm text-muted-foreground hover:text-foreground"
        >
          Vedi tutti
        </Link>
      </CardHeader>
      <CardContent>
        {leads.length === 0 ? (
          <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">
            Nessun lead acquisito
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="h-9">Nome</TableHead>
                <TableHead className="h-9">Stato</TableHead>
                <TableHead className="h-9 text-right">Data</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {leads.map((l) => (
                <LinkTableRow
                  key={l.id}
                  href={`/dashboard/lead/${l.id}`}
                  className="hover:bg-muted/20"
                >
                  <TableCell className="py-2">
                    <Link
                      href={`/dashboard/lead/${l.id}`}
                      prefetch={false}
                      className="block max-w-[16rem] truncate text-sm font-medium hover:underline"
                    >
                      {l.companyName}
                    </Link>
                  </TableCell>
                  <TableCell className="py-2">
                    <StatusBadge kind="lead" value={l.status} />
                  </TableCell>
                  <TableCell className="py-2 text-right text-xs text-muted-foreground">
                    {formatRome(l.createdAt, { day: "2-digit", month: "short" })}
                  </TableCell>
                </LinkTableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
