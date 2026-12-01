"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { DataTablePagination } from "../_components/data-table-pagination";
import { EntityChip } from "../_components/task-list-row";
import { unarchiveTaskAction } from "./actions";

export interface ArchivedTaskView {
  id: string;
  code: string | null;
  title: string;
  priority: string;
  clientName: string | null;
  projectName: string | null;
  assigneeName: string | null;
  workspaceName: string | null;
  statusChangedAt: Date;
  archivedAt: Date;
}

function archiveDate(d: Date): string {
  return formatRome(d, { day: "2-digit", month: "short", year: "numeric" });
}

/**
 * Archivio task in stile data-table, come TaskDataTable — a differenza della
 * vecchia riga flex "stile Jira" (TaskArchiveList/TaskListRow), che restava
 * l'unica vista fuori posto rispetto alla tabella "Task". Sola lettura:
 * niente edit inline, un solo menu azioni con "Riapri".
 */
export function TaskArchiveTable({
  tasks,
  basePath,
  searchParams,
  page,
  pageSize,
  total,
}: {
  tasks: ArchivedTaskView[];
  basePath: string;
  searchParams: Record<string, string | undefined>;
  page: number;
  pageSize: number;
  total: number;
}) {
  const router = useRouter();

  async function reopen(id: string) {
    try {
      const fd = new FormData();
      fd.set("id", id);
      await unarchiveTaskAction(fd);
      toast.success("Task riaperto");
      router.refresh();
    } catch {
      toast.error("Operazione non riuscita");
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
      {tasks.length === 0 ? (
        <p className="p-6 text-center text-sm text-muted-foreground">
          Nessun task archiviato.
        </p>
      ) : (
        <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="h-11 w-20 font-medium text-muted-foreground">
                Task
              </TableHead>
              <TableHead className="h-11 w-full font-medium text-muted-foreground">
                Titolo
              </TableHead>
              <TableHead className="h-11 w-32 font-medium text-muted-foreground">
                Workspace
              </TableHead>
              <TableHead className="h-11 w-28 font-medium text-muted-foreground">
                Assegnatario
              </TableHead>
              <TableHead className="h-11 w-32 font-medium text-muted-foreground">
                Completato il
              </TableHead>
              <TableHead className="h-11 w-32 font-medium text-muted-foreground">
                Archiviato il
              </TableHead>
              <TableHead className="h-11 w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {tasks.map((t) => {
              const href = `/dashboard/task/${t.code ?? t.id}`;
              return (
                <LinkTableRow href={href} key={t.id} className="border-border/60 hover:bg-muted/20">
                  <TableCell className="py-3 align-middle">
                    {t.code ? (
                      <span className="font-mono text-xs text-muted-foreground line-through opacity-60">
                        {t.code}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="py-3 align-middle">
                    <Link
                      href={href}
                      prefetch={false}
                      className="flex min-w-0 max-w-lg items-center gap-2 truncate text-sm font-medium"
                    >
                      <span className="min-w-0 truncate line-through opacity-60">
                        {t.title}
                      </span>
                      {t.clientName ? <EntityChip name={t.clientName} /> : null}
                      {t.projectName ? <EntityChip name={t.projectName} /> : null}
                    </Link>
                  </TableCell>
                  <TableCell className="py-3 align-middle text-sm text-muted-foreground">
                    {t.workspaceName ?? "—"}
                  </TableCell>
                  <TableCell className="py-3 align-middle text-sm text-muted-foreground">
                    {t.assigneeName ?? "—"}
                  </TableCell>
                  <TableCell className="py-3 align-middle text-sm text-muted-foreground">
                    {archiveDate(t.statusChangedAt)}
                  </TableCell>
                  <TableCell className="py-3 align-middle text-sm text-muted-foreground">
                    {archiveDate(t.archivedAt)}
                  </TableCell>
                  <TableCell className="py-3 align-middle">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Azioni: ${t.title}`}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-40">
                        <DropdownMenuItem onSelect={() => router.push(href)}>
                          Visualizza ticket
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => reopen(t.id)}>
                          Riapri
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </LinkTableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      <div className="flex flex-col gap-3 border-t px-4 py-4 md:flex-row md:items-center md:justify-end">
        <DataTablePagination
          page={page}
          pageSize={pageSize}
          total={total}
          basePath={basePath}
          searchParams={searchParams}
        />
      </div>
    </div>
  );
}
