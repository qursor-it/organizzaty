"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, CircleDashed, ExternalLink, X } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Combobox } from "@/components/ui/combobox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { formatRome } from "@/lib/datetime";
import { useReadOnly } from "@/components/read-only/read-only-context";
import { ReadOnlyFieldset, ReadOnlyNotice } from "@/components/read-only/read-only-fieldset";
import { RichField } from "@/components/editor/rich-field";
import { CollapsibleSection } from "@/app/dashboard/_components/collapsible-section";
import { UserAvatar } from "@/app/dashboard/_components/task-list-row";
import { useAutoSave } from "@/app/dashboard/_components/use-auto-save";
import {
  TaskBreadcrumb,
  nextProjectId,
  type TaskBreadcrumbField,
} from "@/app/dashboard/_components/task-breadcrumb";
import { CommentsSection } from "@/app/dashboard/_components/comments-section";
import {
  SubtasksPanel,
  type SubtaskView,
  type SubtasksPanelHandle,
} from "@/app/dashboard/_components/subtasks-panel";
import {
  TaskNotesPanel,
  type TaskNoteView,
} from "@/app/dashboard/_components/task-notes-panel";
import {
  AttachmentSection,
  type AttachmentView,
} from "@/app/dashboard/_components/attachment-section";
import {
  TaskTimeTrackingButton,
  type TimeEntryView,
} from "@/app/dashboard/_components/task-time-tracking";
import type { CommentData } from "@/modules/comments/comment.types";
import { PRIORITY_ICON, statusOptions, TASK_TYPE_ICON, TONE_TEXT_CLASS, statusTone } from "@/lib/status-badge";
import { createProjectInlineAction } from "../progetti/actions";
import { addTimeEntryAction } from "../task/[id]/actions";
import {
  archiveTaskKanbanAction,
  archiveTaskManuallyAction,
  restoreTaskAction,
  unarchiveTaskAction,
  updateTaskKanbanAction,
  type TaskQuickEditState,
} from "./actions";
import { SaveIndicator } from "@/app/dashboard/_components/save-indicator";

const PRIORITIES = statusOptions("priority");
const TASK_TYPES = statusOptions("taskType");
/** Sentinel del Select tipo: "nessun tipo" (Radix vieta value ""). */
const NO_TYPE = "__none__";

export interface QuickEditTask {
  id: string;
  code: string | null;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  type: string | null;
  assignedToId: string | null;
  startDate: string | null;
  dueDate: string | null;
  estimatedHours: number | null;
  actualHours: number;
  workspaceId: string | null;
  clientId: string | null;
  clientName: string | null;
  projectId: string | null;
  columnId: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Payload completo del modal di modifica rapida: il task più i suoi dati
 * "pesanti" (commenti, subtask, note, allegati, tempo tracciato). È la stessa
 * forma sia quando arriva dal render server (deep-link `?task=`) sia quando
 * la board la carica lato client via `GET /api/v1/tasks/[id]/quick-edit` —
 * un'unica sorgente (loadTaskQuickEditPayload) garantisce che le due strade
 * siano identiche.
 */
export interface QuickEditPayload {
  task: QuickEditTask;
  comments: CommentData[];
  subtasks: SubtaskView[];
  notes: TaskNoteView[];
  attachments: AttachmentView[];
  entries: TimeEntryView[];
}

/** Campi inviati dal form: il patch porta il valore appena scelto, non ancora in stato. */
type TaskFieldPatch = Partial<{
  columnId: string;
  priority: string;
  type: string;
  assignedToId: string;
  clientId: string;
  projectId: string;
  workspaceId: string;
  startDate: string;
  dueDate: string;
}>;

function dateInput(d: string | null): string {
  return d ? d.slice(0, 10) : "";
}

function SidebarRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-9 items-center gap-2 rounded px-1 transition-colors hover:bg-muted/60">
      <span className="w-28 shrink-0 text-xs text-muted-foreground">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

const sidebarSelectTrigger =
  "h-8 w-full border-0 bg-transparent px-2 text-sm shadow-none focus:ring-0 focus-visible:ring-0";
const sidebarInput =
  "h-8 border-0 bg-transparent px-2 text-sm shadow-none focus-visible:ring-0";

export function TaskQuickEditDialog({
  task,
  columns,
  workspaces,
  users,
  clients,
  projects,
  basePath,
  workspaceId,
  comments = [],
  subtasks = [],
  notes = [],
  attachments = [],
  canManageAttachments = false,
  maxUploadBytes,
  entries = [],
  currentUserId,
  canDeleteAnyComment = false,
  canCreateProject = false,
  onClose,
  onDataChanged,
}: {
  task: QuickEditTask;
  columns: { id: string; name: string }[];
  workspaces: { id: string; name: string }[];
  users: { id: string; name: string }[];
  clients: { id: string; name: string }[];
  projects: { id: string; name: string; clientId: string }[];
  basePath: string;
  workspaceId?: string | null;
  comments?: CommentData[];
  subtasks?: SubtaskView[];
  notes?: TaskNoteView[];
  attachments?: AttachmentView[];
  canManageAttachments?: boolean;
  /** Limite upload server (`MAX_UPLOAD_BYTES`), inoltrato ad AttachmentSection. */
  maxUploadBytes?: number;
  entries?: TimeEntryView[];
  currentUserId: string;
  canDeleteAnyComment?: boolean;
  /** Abilita "Crea «nome»" nel segmento progetto del breadcrumb (owner/admin). */
  canCreateProject?: boolean;
  /**
   * Chiusura pilotata dal contenitore (board): quando presente, il modal è
   * gestito da stato client e la chiusura è istantanea (nessun round-trip RSC).
   * Assente = fallback legacy che naviga via URL (usato dai test unitari).
   */
  onClose?: () => void;
  /**
   * Da chiamare dopo una mutation del modal che NON tiene uno stato
   * ottimistico proprio (tempo tracciato, allegati): il contenitore ricarica
   * il payload, altrimenti il valore appena inserito non comparirebbe.
   */
  onDataChanged?: () => void;
}) {
  const router = useRouter();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [deleting, startDelete] = useTransition();
  const [archiving, startArchive] = useTransition();
  const subtasksPanelRef = useRef<SubtasksPanelHandle>(null);
  const taskPath = `/dashboard/task/${task.code ?? task.id}`;

  // Titolo controllato. La descrizione NON è più stato controllato: è un
  // documento collaborativo live (Yjs + Hocuspocus, vedi RichField sotto), il
  // sidecar la persiste in autonomia — l'autosave di questo form non deve
  // più leggerla/inviarla (stesso pattern di NoteEditDialog/updateNoteAction).
  const { readOnly } = useReadOnly();
  const [title, setTitle] = useState(task.title);

  // Metadata controllati: i loro valori vengono trasmessi via latestRef nell'auto-save.
  const [columnIdVal, setColumnIdVal] = useState(task.columnId ?? "");
  const [priorityVal, setPriorityVal] = useState(task.priority);
  const [typeVal, setTypeVal] = useState(task.type ?? NO_TYPE);
  const [assignedToIdVal, setAssignedToIdVal] = useState(
    task.assignedToId ?? "",
  );
  const [clientIdVal, setClientIdVal] = useState(task.clientId ?? "");
  const [projectIdVal, setProjectIdVal] = useState(task.projectId ?? "");
  // Progetti creati al volo da questo modale: si sommano a quelli del server
  // finché il refresh non li include (vedi handleCreateProject).
  const [createdProjects, setCreatedProjects] = useState<
    { id: string; name: string; clientId: string }[]
  >([]);
  const allProjects = createdProjects.length
    ? [...projects, ...createdProjects]
    : projects;
  const [workspaceIdVal, setWorkspaceIdVal] = useState(
    task.workspaceId ?? "",
  );
  const [startDateVal, setStartDateVal] = useState(dateInput(task.startDate));
  const [dueDateVal, setDueDateVal] = useState(dateInput(task.dueDate));
  const [estimatedHoursVal, setEstimatedHoursVal] = useState(
    task.estimatedHours != null ? String(task.estimatedHours) : "",
  );

  // HTML corrente dell'editor di fallback (WS giù); null = mai toccato.
  const fallbackDescriptionRef = useRef<string | null>(null);

  // Ref sempre aggiornato con i valori correnti (effetto senza deps → ogni render).
  const latestRef = useRef({
    taskId: task.id,
    title,
    columnId: columnIdVal,
    priority: priorityVal,
    type: typeVal,
    assignedToId: assignedToIdVal,
    clientId: clientIdVal,
    projectId: projectIdVal,
    workspaceId: workspaceIdVal,
    startDate: startDateVal,
    dueDate: dueDateVal,
    estimatedHours: estimatedHoursVal,
  });
  useEffect(() => {
    latestRef.current = {
      taskId: task.id,
      title,
      columnId: columnIdVal,
      priority: priorityVal,
      type: typeVal,
      assignedToId: assignedToIdVal,
      clientId: clientIdVal,
      projectId: projectIdVal,
      workspaceId: workspaceIdVal,
      startDate: startDateVal,
      dueDate: dueDateVal,
      estimatedHours: estimatedHoursVal,
    };
  });

  // Sincronizza se il task cambia (navigazione tra task con modal aperto).
  useEffect(() => {
    autoSave.reset();
    setTitle(task.title);
    setColumnIdVal(task.columnId ?? "");
    setPriorityVal(task.priority);
    setTypeVal(task.type ?? NO_TYPE);
    setAssignedToIdVal(task.assignedToId ?? "");
    setClientIdVal(task.clientId ?? "");
    setProjectIdVal(task.projectId ?? "");
    setWorkspaceIdVal(task.workspaceId ?? "");
    setStartDateVal(dateInput(task.startDate));
    setDueDateVal(dateInput(task.dueDate));
    setEstimatedHoursVal(
      task.estimatedHours != null ? String(task.estimatedHours) : "",
    );
    fallbackDescriptionRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id]);

  /**
   * Ogni salvataggio invia lo stato completo del form: `saveNow` e `saveSoon`
   * differiscono solo per *quando* parte, mai per cosa mandano.
   */
  const autoSave = useAutoSave<TaskFieldPatch>(async (patch) => {
    const v = { ...latestRef.current, ...patch };
    const fd = new FormData();
    fd.set("id", v.taskId);
    fd.set("title", v.title);
    fd.set("columnId", v.columnId);
    fd.set("priority", v.priority);
    // Sentinel → "": il service azzera il campo solo su stringa vuota
    // (clearableEnum), mai su valori arbitrari come "__none__".
    fd.set("type", v.type === NO_TYPE ? "" : v.type);
    fd.set("assignedToId", v.assignedToId);
    fd.set("clientId", v.clientId);
    fd.set("projectId", v.projectId);
    fd.set("workspaceId", v.workspaceId);
    fd.set("startDate", v.startDate);
    fd.set("dueDate", v.dueDate);
    fd.set("estimatedHours", v.estimatedHours);
    // In modalità fallback (WS giù) la descrizione NON è persistita dal
    // sidecar: viaggia qui, con l'autosave (readCollabField lato action la
    // include solo se presente). null = fallback mai toccato → non inviare.
    if (fallbackDescriptionRef.current !== null) {
      fd.set("description", fallbackDescriptionRef.current);
    }
    const result = await updateTaskKanbanAction({} as TaskQuickEditState, fd);
    // Niente router.refresh() qui: i campi del modal vengono dallo stato
    // locale, già aggiornato. La card dietro il modal si allinea comunque
    // tramite l'eco SSE di questo stesso salvataggio (BoardSyncProvider,
    // vedi kanban-board.tsx) — un refresh esplicito qui ne farebbe un secondo.
    return { ok: Boolean(result.success), error: result.error };
  });

  // `saveNow` per le scelte discrete (select, combobox, date, breadcrumb),
  // `saveSoon` per i campi che si scrivono (titolo, ore, descrizione di
  // fallback): salvare a ogni tasto sarebbe una richiesta per carattere.
  const { saveNow, saveSoon } = autoSave;

  function handleBreadcrumbChange(field: TaskBreadcrumbField, value: string) {
    if (field === "clientId") {
      // Cambiando cliente il progetto può decadere: entrambi nello stesso invio.
      const projectId = nextProjectId(projectIdVal, value, allProjects);
      setClientIdVal(value);
      setProjectIdVal(projectId);
      saveNow({ clientId: value, projectId });
    } else if (field === "projectId") {
      setProjectIdVal(value);
      saveNow({ projectId: value });
    } else {
      setWorkspaceIdVal(value);
      saveNow({ workspaceId: value });
    }
  }

  /**
   * Crea un progetto per il cliente selezionato e lo assegna subito al task.
   * Il progetto appena creato non è ancora nella lista che arriva dal server:
   * lo si aggiunge a `createdProjects` così il breadcrumb ne mostra il nome
   * subito. La board dietro il modal si allinea tramite l'eco SSE del
   * saveNow qui sotto (assegna il progetto al task), non serve un refresh
   * esplicito.
   */
  async function handleCreateProject(name: string): Promise<boolean> {
    if (!clientIdVal) return false;
    const result = await createProjectInlineAction({ name, clientId: clientIdVal });
    if ("error" in result) {
      toast.error(result.error);
      return false;
    }
    setCreatedProjects((prev) => [...prev, result]);
    setProjectIdVal(result.id);
    saveNow({ projectId: result.id });
    toast.success(`Progetto «${result.name}» creato`);
    return true;
  }

  function close() {
    if (onClose) {
      onClose();
      return;
    }
    const qs = workspaceId ? `?workspace=${workspaceId}` : "";
    router.push(`${basePath}${qs}`);
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent
        showCloseButton={false}
        // Su telefono il modal occupa tutto lo schermo: col margine e l'85%
        // dell'altezza restava poco spazio per titolo e descrizione.
        className="flex h-[85dvh] flex-col overflow-hidden p-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-full max-sm:rounded-none max-sm:border-0 sm:max-w-[78vw]"
      >

        {/* ── Header ── */}
        <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2.5">
          <DialogTitle className="sr-only">Modifica task</DialogTitle>
          <TaskBreadcrumb
            workspace={workspaces.find((w) => w.id === workspaceIdVal) ?? null}
            client={clients.find((c) => c.id === clientIdVal) ?? null}
            project={allProjects.find((p) => p.id === projectIdVal) ?? null}
            code={task.code}
            taskHref={taskPath}
            workspaces={workspaces}
            clients={clients}
            projects={allProjects}
            hrefs={{
              workspace: workspaceIdVal
                ? `${basePath}?workspace=${workspaceIdVal}`
                : undefined,
              client: clientIdVal ? `/dashboard/clienti/${clientIdVal}` : undefined,
              project: projectIdVal ? `/dashboard/progetti/${projectIdVal}` : undefined,
            }}
            onChange={handleBreadcrumbChange}
            onCreateProject={canCreateProject ? handleCreateProject : undefined}
          />

          <div className="ml-auto flex shrink-0 items-center gap-3">
            <SaveIndicator
              status={autoSave.status}
              error={autoSave.error}
              onRetry={saveNow}
            />
            <Link
              href={taskPath}
              className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground hover:underline"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Apri
            </Link>
            <DialogClose
              className="-mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Chiudi"
            >
              <X className="h-4 w-4" />
            </DialogClose>
          </div>
        </div>

        {/* ── Corpo a due colonne ──
            Da md le due colonne scorrono ciascuna per conto suo. Sotto md sono
            impilate e scorre il corpo intero: con uno scroll per colonna la
            sidebar (shrink-0) prendeva tutta l'altezza e schiacciava a zero la
            colonna del contenuto, così titolo e descrizione non si vedevano. */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">

          {/* Colonna sinistra: contenuto + commenti */}
          <div className="flex flex-col md:flex-1 md:overflow-y-auto">

            <div className="flex flex-col gap-4 px-4 pb-6 pt-0 sm:px-8">
              {/* Titolo: textarea invece di input a riga singola, così un
                  titolo lungo va a capo (field-sizing-content) invece di
                  tagliarsi silenziosamente ai bordi del campo. */}
              <Textarea
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value.replace(/\s*\n+\s*/g, " "));
                  saveSoon();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                }}
                rows={1}
                required
                readOnly={readOnly}
                aria-label="Titolo"
                placeholder="Titolo task"
                className="min-h-0 resize-none overflow-hidden border-0 px-0 py-1 !text-2xl sm:!text-3xl !font-bold leading-tight shadow-none placeholder:text-muted-foreground/50 focus-visible:ring-0"
              />

              {/* Descrizione: sempre visibile (editor collaborativo live, mai smontato) */}
              <div>
                <p className="mb-2 text-sm font-semibold">Descrizione</p>
                <RichField
                  key={task.id}
                  mode="edit"
                  entity="task"
                  id={task.id}
                  field="description"
                  fallbackValue={task.description ?? ""}
                  placeholder="Aggiungi una descrizione, checklist o link…"
                  minHeightPx={220}
                  editable={!readOnly}
                  imageUpload={{ entityType: "task", entityId: task.id }}
                  onFallbackChange={(html) => {
                    fallbackDescriptionRef.current = html;
                    saveSoon();
                  }}
                />
              </div>

              <AttachmentSection
                entityType="task"
                entityId={task.id}
                attachments={attachments}
                canUpload={canManageAttachments && !readOnly}
                canDelete={canManageAttachments && !readOnly}
                maxUploadBytes={maxUploadBytes}
                onChanged={onDataChanged}
              />

              <CollapsibleSection
                title={`Subtask${subtasks.length > 0 ? ` (${subtasks.filter((s) => s.done).length}/${subtasks.length})` : ""}`}
                defaultOpen
              >
                <ReadOnlyFieldset>
                  <SubtasksPanel
                    ref={subtasksPanelRef}
                    taskId={task.id}
                    subtasks={subtasks}
                    onChanged={onDataChanged}
                  />
                </ReadOnlyFieldset>
              </CollapsibleSection>

              <CollapsibleSection
                title={`Commenti${comments.length > 0 ? ` (${comments.length})` : ""}`}
                defaultOpen
              >
                <CommentsSection
                  entityType="task"
                  entityId={task.id}
                  path={taskPath}
                  comments={comments}
                  currentUserId={currentUserId}
                  canDeleteAny={canDeleteAnyComment}
                  canComment={!readOnly}
                  onChanged={onDataChanged}
                />
              </CollapsibleSection>
            </div>
          </div>

          {/* Sidebar destra: metadata controllati */}
          <div className="w-full shrink-0 border-t bg-muted/20 px-4 py-5 sm:px-5 md:w-[26rem] md:overflow-y-auto md:border-t-0 md:border-l">
            <ReadOnlyNotice className="mb-3 px-1" />
            <ReadOnlyFieldset>
            <div className="flex items-center justify-between gap-2">
              <Select
                value={columnIdVal}
                onValueChange={(val) => {
                  setColumnIdVal(val);
                  saveNow({ columnId: val });
                }}
              >
                <SelectTrigger className="h-9 w-fit gap-1.5 rounded-md border px-3 text-sm font-semibold shadow-none">
                  <SelectValue placeholder="Nessuna colonna" />
                </SelectTrigger>
                <SelectContent position="popper" align="start">
                  {columns.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    disabled={archiving}
                    className="flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
                  >
                    {archiving ? "…" : "Azioni"}
                    <ChevronDown className="h-3 w-3" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={() => {
                      if (task.archivedAt) {
                        const fd = new FormData();
                        fd.set("id", task.id);
                        startArchive(async () => {
                          try {
                            await unarchiveTaskAction(fd);
                            toast.success("Task riaperto");
                          } catch {
                            toast.error("Operazione non riuscita");
                          }
                        });
                      } else {
                        setConfirmArchive(true);
                      }
                    }}
                  >
                    {task.archivedAt ? "Riapri" : "Archivia"}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setConfirmDelete(true)}
                  >
                    Elimina
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Eliminare «{task.title}»?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Il task uscirà dalla board. Potrai annullare l&apos;operazione
                      subito dopo, dalla notifica in basso a destra.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Annulla</AlertDialogCancel>
                    <AlertDialogAction
                      variant="destructive"
                      disabled={deleting}
                      onClick={(event) => {
                        event.preventDefault();
                        const fd = new FormData();
                        fd.set("id", task.id);
                        const previousStatus = task.status;
                        startDelete(async () => {
                          try {
                            await archiveTaskKanbanAction(fd);
                            setConfirmDelete(false);
                            close();
                            toast.success("Task eliminato", {
                              duration: 8000,
                              action: {
                                label: "Annulla",
                                onClick: () => {
                                  restoreTaskAction(task.id, previousStatus).then((res) => {
                                    if (res.ok) {
                                      toast.success("Task ripristinato");
                                      router.refresh();
                                    } else {
                                      toast.error(res.error);
                                    }
                                  });
                                },
                              },
                            });
                          } catch {
                            toast.error("Impossibile eliminare il task");
                          }
                        });
                      }}
                    >
                      {deleting ? "Eliminazione…" : "Elimina"}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>

              <AlertDialog open={confirmArchive} onOpenChange={setConfirmArchive}>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Archiviare «{task.title}»?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Il task uscirà dalla board e non sarà più visibile tra i task
                      attivi. Resterà consultabile e potrai riaprirlo in qualsiasi
                      momento dall&apos;archivio task.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Annulla</AlertDialogCancel>
                    <AlertDialogAction
                      disabled={archiving}
                      onClick={(event) => {
                        event.preventDefault();
                        const fd = new FormData();
                        fd.set("id", task.id);
                        startArchive(async () => {
                          try {
                            await archiveTaskManuallyAction(fd);
                            toast.success("Task archiviato");
                            setConfirmArchive(false);
                            close();
                          } catch {
                            toast.error("Operazione non riuscita");
                          }
                        });
                      }}
                    >
                      {archiving ? "Archiviazione…" : "Archivia"}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>

            <div className="mt-4">
              <CollapsibleSection title="Dettagli" defaultOpen>
                <div className="flex flex-col">
                  <SidebarRow label="Assegnatario">
                    <Combobox
                      value={assignedToIdVal}
                      onValueChange={(val) => {
                        setAssignedToIdVal(val);
                        saveNow({ assignedToId: val });
                      }}
                      options={[
                        {
                          value: "",
                          label: "Non assegnato",
                          icon: <UserAvatar userId={null} name={null} />,
                        },
                        ...users.map((u) => ({
                          value: u.id,
                          label: u.name,
                          icon: <UserAvatar userId={u.id} name={u.name} />,
                        })),
                      ]}
                      placeholder="Non assegnato"
                      searchPlaceholder="Cerca utente…"
                      className={sidebarSelectTrigger}
                    />
                  </SidebarRow>

                  <SidebarRow label="Priorità">
                    <Select
                      value={priorityVal}
                      onValueChange={(val) => {
                        setPriorityVal(val);
                        saveNow({ priority: val });
                      }}
                    >
                      <SelectTrigger className={sidebarSelectTrigger}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {PRIORITIES.map((p) => {
                          const PIcon = PRIORITY_ICON[p.value] ?? PRIORITY_ICON.medium;
                          return (
                            <SelectItem key={p.value} value={p.value}>
                              <PIcon className={cn("h-3.5 w-3.5", TONE_TEXT_CLASS[statusTone("priority", p.value)])} />
                              {p.label}
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                  </SidebarRow>

                  <SidebarRow label="Tipo">
                    <Select
                      value={typeVal}
                      onValueChange={(val) => {
                        setTypeVal(val);
                        saveNow({ type: val });
                      }}
                    >
                      <SelectTrigger className={sidebarSelectTrigger}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_TYPE}>
                          <CircleDashed className="h-3.5 w-3.5 text-muted-foreground" />
                          Nessuno
                        </SelectItem>
                        {TASK_TYPES.map((t) => {
                          const TIcon = TASK_TYPE_ICON[t.value] ?? CircleDashed;
                          return (
                            <SelectItem key={t.value} value={t.value}>
                              <TIcon className={cn("h-3.5 w-3.5", TONE_TEXT_CLASS[statusTone("taskType", t.value)])} />
                              {t.label}
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                  </SidebarRow>

                  <SidebarRow label="Data inizio">
                    <Input
                      type="date"
                      aria-label="Data inizio"
                      value={startDateVal}
                      onChange={(e) => {
                        setStartDateVal(e.target.value);
                        saveNow({ startDate: e.target.value });
                      }}
                      className={sidebarInput}
                    />
                  </SidebarRow>

                  <SidebarRow label="Scadenza">
                    <Input
                      type="date"
                      aria-label="Scadenza"
                      value={dueDateVal}
                      onChange={(e) => {
                        setDueDateVal(e.target.value);
                        saveNow({ dueDate: e.target.value });
                      }}
                      className={sidebarInput}
                    />
                  </SidebarRow>

                  <SidebarRow label="Ore stimate">
                    <Input
                      type="number"
                      step="0.25"
                      min="0"
                      aria-label="Ore stimate"
                      value={estimatedHoursVal}
                      onChange={(e) => {
                        setEstimatedHoursVal(e.target.value);
                        saveSoon();
                      }}
                      placeholder="Nessun tempo stimato"
                      className={cn(sidebarInput, "placeholder:text-xs")}
                    />
                  </SidebarRow>

                  <SidebarRow label="Tracciamento temporale">
                    <TaskTimeTrackingButton
                      taskId={task.id}
                      entries={entries}
                      estimatedHours={task.estimatedHours}
                      addAction={addTimeEntryAction}
                      onRecorded={onDataChanged}
                    />
                  </SidebarRow>
                </div>
              </CollapsibleSection>
            </div>

            <div className="mt-3">
              <CollapsibleSection
                title={`Note collegate${notes.length > 0 ? ` (${notes.length})` : ""}`}
                defaultOpen
              >
                <TaskNotesPanel
                  taskId={task.id}
                  notes={notes}
                  onChanged={onDataChanged}
                />
              </CollapsibleSection>
            </div>
            </ReadOnlyFieldset>

            <p className="mt-4 px-1 text-xs text-muted-foreground">
              Creato il{" "}
              {formatRome(new Date(task.createdAt), { day: "2-digit", month: "short", year: "numeric" })}
              {" · "}
              Aggiornato il{" "}
              {formatRome(new Date(task.updatedAt), { day: "2-digit", month: "short", year: "numeric" })}
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
