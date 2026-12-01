"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Columns3, Lock, MoreHorizontal, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ReadOnlyFieldset } from "@/components/read-only/read-only-fieldset";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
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
import { isTaskClosed } from "@/lib/task-status";
import { cn } from "@/lib/utils";
import { DataTablePagination } from "../_components/data-table-pagination";
import { FilterBar, FilterSearchInput, FilterSelect } from "../_components/filter-bar";
import { SortableTableHead } from "../_components/sortable-table-head";
import { LinkTableRow } from "../_components/link-table-row";
import {
  AssigneePicker,
  EntityChip,
  PriorityPicker,
  StatusPicker,
  type TaskRowData,
  type TaskRowPatch,
} from "../_components/task-list-row";
import { ConfirmDialog } from "../_components/confirm-dialog";
import { deleteTaskAction, updateTaskInlineAction } from "./actions";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

interface ColumnVisibility {
  status: boolean;
  priority: boolean;
  assignee: boolean;
}

const DEFAULT_COLUMNS: ColumnVisibility = { status: true, priority: true, assignee: true };

/**
 * Tabella task principale, in stile data-table (checkbox selezione, colonna
 * Titolo ordinabile, colonne nascondibili, paginazione numerata) — a
 * differenza di TaskList/TaskListRow (riga flex "stile Jira" usata invece da
 * archivio kanban, tabella task progetto, archivio task, che restano
 * invariati). La selezione riga è solo di stato/visiva: nessuna azione bulk
 * collegata, come nel riferimento di design. L'edit inline riusa gli stessi
 * picker (Status/Priority/Assignee) di TaskListRow. Struttura/spaziatura
 * replicano il riferimento (card unica bordata con toolbar+tabella+footer).
 */
export function TaskDataTable({
  initialTasks,
  users,
  basePath,
  searchParams,
  sort,
  dir,
  page,
  pageSize,
  total,
  search,
  status,
  priority,
  statusOptions,
  priorityOptions,
  canDelete = false,
}: {
  initialTasks: TaskRowData[];
  users: { id: string; name: string }[];
  basePath: string;
  searchParams: Record<string, string | undefined>;
  sort?: string;
  dir?: "asc" | "desc";
  page: number;
  pageSize: number;
  total: number;
  search: string;
  status: string;
  priority: string;
  statusOptions: { value: string; label: string }[];
  priorityOptions: { value: string; label: string }[];
  canDelete?: boolean;
}) {
  const router = useRouter();
  const [tasks, setTasks] = useState(initialTasks);
  useEffect(() => setTasks(initialTasks), [initialTasks]);
  const [, startTransition] = useTransition();
  const [deleting, startDelete] = useTransition();
  const [deleteTarget, setDeleteTarget] = useState<TaskRowData | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [columns, setColumns] = useState<ColumnVisibility>(DEFAULT_COLUMNS);

  // Nuova pagina/filtro → la selezione precedente non ha più senso.
  useEffect(() => setSelected(new Set()), [initialTasks]);

  function patch(taskId: string, p: TaskRowPatch) {
    const prev = tasks;
    setTasks((ts) =>
      ts.map((t) =>
        t.id === taskId
          ? {
              ...t,
              ...(p.status !== undefined ? { status: p.status } : {}),
              ...(p.priority !== undefined ? { priority: p.priority } : {}),
              ...(p.assignedToId !== undefined
                ? {
                    assignedToId: p.assignedToId,
                    assigneeName:
                      users.find((u) => u.id === p.assignedToId)?.name ?? null,
                  }
                : {}),
            }
          : t,
      ),
    );
    startTransition(async () => {
      const res = await updateTaskInlineAction(taskId, {
        ...(p.status !== undefined ? { status: p.status } : {}),
        ...(p.priority !== undefined ? { priority: p.priority } : {}),
        ...(p.assignedToId !== undefined
          ? { assignedToId: p.assignedToId ?? "" }
          : {}),
      });
      if (!res.ok) {
        setTasks(prev);
        toast.error(res.error ?? "Aggiornamento non riuscito");
      }
    });
  }

  function confirmDelete() {
    const target = deleteTarget;
    if (!target) return;
    startDelete(async () => {
      const res = await deleteTaskAction(target.id);
      if (!res.ok) {
        toast.error(res.error ?? "Eliminazione non riuscita");
        return;
      }
      toast.success("Task eliminato");
      setDeleteTarget(null);
      router.refresh();
    });
  }

  function toggleAll(checked: boolean) {
    setSelected(checked ? new Set(tasks.map((t) => t.id)) : new Set());
  }

  function toggleOne(id: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  const allSelected = tasks.length > 0 && selected.size === tasks.length;
  const someSelected = selected.size > 0 && !allSelected;

  return (
    <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
      <div className="flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
        <FilterBar className="flex-1">
          <FilterSearchInput
            paramKey="search"
            value={search}
            placeholder="Cerca per titolo…"
            aria-label="Cerca task"
            className="h-9 w-full sm:w-64"
          />
          <FilterSelect
            paramKey="status"
            value={status}
            placeholder="Tutti gli stati"
            options={statusOptions}
            className="h-9 w-full sm:w-40"
            ariaLabel="Filtra per stato"
          />
          <FilterSelect
            paramKey="priority"
            value={priority}
            placeholder="Tutte le priorità"
            options={priorityOptions}
            className="h-9 w-full sm:w-40"
            ariaLabel="Filtra per priorità"
          />
        </FilterBar>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="hidden lg:flex">
              <Columns3 className="h-4 w-4" />
              Colonne
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            <DropdownMenuLabel>Mostra colonne</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={columns.status}
              onCheckedChange={(v) => setColumns((c) => ({ ...c, status: v === true }))}
            >
              Stato
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              checked={columns.priority}
              onCheckedChange={(v) => setColumns((c) => ({ ...c, priority: v === true }))}
            >
              Priorità
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              checked={columns.assignee}
              onCheckedChange={(v) => setColumns((c) => ({ ...c, assignee: v === true }))}
            >
              Assegnatario
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {tasks.length === 0 ? (
        <EmptyState title="Nessun task" />
      ) : (
        <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-10">
                <Checkbox
                  checked={someSelected ? "indeterminate" : allSelected}
                  onCheckedChange={(v) => toggleAll(v === true)}
                  aria-label="Seleziona tutti i task"
                />
              </TableHead>
              <TableHead className="h-11 w-20 font-medium text-muted-foreground">
                Task
              </TableHead>
              <SortableTableHead
                label="Titolo"
                sortKey="title"
                currentSort={sort}
                currentDir={dir}
                basePath={basePath}
                searchParams={searchParams}
                className="h-11 w-full font-medium text-muted-foreground"
              />
              {columns.status ? (
                <TableHead className="h-11 w-36 font-medium text-muted-foreground">
                  Stato
                </TableHead>
              ) : null}
              {columns.priority ? (
                <TableHead className="h-11 w-28 font-medium text-muted-foreground">
                  Priorità
                </TableHead>
              ) : null}
              {columns.assignee ? (
                <TableHead className="h-11 w-24 font-medium text-muted-foreground">
                  Assegnatario
                </TableHead>
              ) : null}
              <TableHead className="h-11 w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {tasks.map((t) => {
              const closed = isTaskClosed(t.status);
              const href = `/dashboard/task/${t.code ?? t.id}`;
              const isSelected = selected.has(t.id);
              return (
                <LinkTableRow
                  href={href}
                  key={t.id}
                  data-state={isSelected ? "selected" : undefined}
                  className="border-border/60 hover:bg-muted/20"
                >
                  <TableCell className="py-3 align-middle">
                    <Checkbox
                      checked={isSelected}
                      onCheckedChange={(v) => toggleOne(t.id, v === true)}
                      aria-label={`Seleziona ${t.title}`}
                    />
                  </TableCell>
                  <TableCell className="py-3 align-middle">
                    {t.code ? (
                      <span
                        className={cn(
                          "font-mono text-xs text-muted-foreground",
                          closed && "line-through opacity-60",
                        )}
                      >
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
                      {t.isPrivate ? (
                        <Lock
                          className="h-3 w-3 shrink-0 text-muted-foreground"
                          aria-label="Privato"
                        />
                      ) : null}
                      <span className="min-w-0 truncate">{t.title}</span>
                      {t.clientName ? <EntityChip name={t.clientName} /> : null}
                      {t.projectName ? <EntityChip name={t.projectName} /> : null}
                    </Link>
                  </TableCell>
                  {columns.status ? (
                    <TableCell className="py-3 align-middle">
                      <ReadOnlyFieldset>
                        <StatusPicker
                          value={t.status}
                          onSelect={(s) => patch(t.id, { status: s })}
                        />
                      </ReadOnlyFieldset>
                    </TableCell>
                  ) : null}
                  {columns.priority ? (
                    <TableCell className="py-3 align-middle">
                      <ReadOnlyFieldset>
                        <PriorityPicker
                          value={t.priority}
                          onSelect={(p) => patch(t.id, { priority: p })}
                          showLabel
                        />
                      </ReadOnlyFieldset>
                    </TableCell>
                  ) : null}
                  {columns.assignee ? (
                    <TableCell className="py-3 align-middle">
                      <ReadOnlyFieldset>
                        <AssigneePicker
                          assignedToId={t.assignedToId}
                          assigneeName={t.assigneeName}
                          users={users}
                          onSelect={(id) => patch(t.id, { assignedToId: id })}
                        />
                      </ReadOnlyFieldset>
                    </TableCell>
                  ) : null}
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
                      <DropdownMenuContent align="end" className="w-44">
                        <DropdownMenuItem onSelect={() => router.push(href)}>
                          Visualizza ticket
                        </DropdownMenuItem>
                        {canDelete ? (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => setDeleteTarget(t)}
                            >
                              <Trash2 className="size-3.5" />
                              Elimina
                            </DropdownMenuItem>
                          </>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </LinkTableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      <div className="flex flex-col gap-3 border-t px-4 py-4 md:flex-row md:items-center md:justify-between">
        <p className="text-sm text-muted-foreground">
          {selected.size} di {tasks.length} righe selezionate.
        </p>
        <DataTablePagination
          page={page}
          pageSize={pageSize}
          total={total}
          basePath={basePath}
          searchParams={searchParams}
        />
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null);
        }}
        title={`Eliminare «${deleteTarget?.title}»?`}
        description="Il task verrà eliminato e tolto dalle liste attive."
        pending={deleting}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
