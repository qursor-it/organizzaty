"use client";

import { ReadOnlyFieldset, ReadOnlyNotice } from "@/components/read-only/read-only-fieldset";
import { useReadOnly } from "@/components/read-only/read-only-context";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, CircleDashed } from "lucide-react";
import { toast } from "sonner";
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
import { ConfirmDeleteButton } from "@/app/dashboard/_components/confirm-delete-button";
import { RichField } from "@/components/editor/rich-field";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatRome } from "@/lib/datetime";
import {
  PRIORITY_ICON,
  SOFT_TONE_CLASS,
  statusOptions,
  statusTone,
  TASK_TYPE_ICON,
  TONE_TEXT_CLASS,
} from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import { createProjectInlineAction } from "../../progetti/actions";
import {
  addTimeEntryAction,
  archiveTaskAction,
  updateTaskDetailAction,
  type TaskDetailState,
} from "./actions";
import type { CommentData } from "@/modules/comments/comment.types";
import { SaveIndicator } from "@/app/dashboard/_components/save-indicator";

const STATUSES = statusOptions("task", ["archived"]);
const PRIORITIES = statusOptions("priority");
const TASK_TYPES = statusOptions("taskType");
/** Sentinel del Select tipo: "nessun tipo" (Radix vieta value ""). */
const NO_TYPE = "__none__";

export interface TaskView {
  id: string;
  code: string | null;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  type: string | null;
  assignedToId: string | null;
  clientId: string | null;
  projectId: string | null;
  startDate: Date | null;
  dueDate: Date | null;
  estimatedHours: number | null;
  actualHours: number;
  workspaceId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Campi inviati dal form: il patch porta il valore appena scelto, non ancora in stato. */
type TaskFieldPatch = Partial<{
  status: string;
  priority: string;
  type: string;
  assignedToId: string;
  clientId: string;
  projectId: string;
  workspaceId: string;
  startDate: string;
  dueDate: string;
}>;

function dateInput(d: Date | null): string {
  if (!d) return "";
  const t = new Date(d);
  // Date corrotte (es. record migrati) → campo vuoto invece di far crashare
  // il render con "RangeError: Invalid time value".
  return Number.isNaN(t.getTime()) ? "" : t.toISOString().slice(0, 10);
}

const sidebarSelectTrigger =
  "h-8 w-full border-0 bg-transparent px-2 text-sm shadow-none focus:ring-0 focus-visible:ring-0";
const sidebarInput =
  "h-8 border-0 bg-transparent px-2 text-sm shadow-none focus-visible:ring-0";

function SidebarRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-9 items-center gap-2 rounded px-1 transition-colors hover:bg-muted/60">
      <span className="w-24 shrink-0 text-xs text-muted-foreground sm:w-28">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function TaskDetail({
  task,
  users,
  workspaces,
  clients,
  projects,
  entries,
  comments,
  subtasks,
  notes,
  attachments,
  canManageAttachments,
  maxUploadBytes,
  currentUserId,
  canDeleteAny,
  canComment = true,
  canCreateProject = false,
  path,
  boardBasePath,
  backHref = "/dashboard/task",
}: {
  task: TaskView;
  users: { id: string; name: string }[];
  workspaces: { id: string; name: string }[];
  clients: { id: string; name: string }[];
  projects: { id: string; name: string; clientId: string }[];
  entries: TimeEntryView[];
  comments: CommentData[];
  subtasks: SubtaskView[];
  notes: TaskNoteView[];
  attachments: AttachmentView[];
  canManageAttachments: boolean;
  /** Limite upload server (`MAX_UPLOAD_BYTES`), inoltrato ad AttachmentSection. */
  maxUploadBytes?: number;
  currentUserId: string;
  canDeleteAny: boolean;
  /** Falso con la sola lettura sui commenti: il form per scrivere non compare. */
  canComment?: boolean;
  /** Abilita "Crea «nome»" nel segmento progetto del breadcrumb (owner/admin). */
  canCreateProject?: boolean;
  path: string;
  /** Base della board da cui arriva il task (kanban o kanban-personale). */
  boardBasePath: string;
  /** Dove portano "Indietro" e l'eliminazione (default: elenco task). */
  backHref?: string;
}) {
  // Titolo controllato. La descrizione NON è più stato controllato: è un
  // documento collaborativo live (Yjs + Hocuspocus, vedi RichField sotto), il
  // sidecar la persiste in autonomia — l'autosave di questo form non deve
  // più leggerla/inviarla (stesso pattern di NoteEditDialog/updateNoteAction).
  const { readOnly } = useReadOnly();
  const [title, setTitle] = useState(task.title);

  // Metadata controllati
  const [statusVal, setStatusVal] = useState(task.status);
  const [priorityVal, setPriorityVal] = useState(task.priority);
  const [typeVal, setTypeVal] = useState(task.type ?? NO_TYPE);
  const [assignedToIdVal, setAssignedToIdVal] = useState(
    task.assignedToId ?? "",
  );
  const [clientIdVal, setClientIdVal] = useState(task.clientId ?? "");
  const [projectIdVal, setProjectIdVal] = useState(task.projectId ?? "");
  // Progetti creati al volo da questa pagina: si sommano a quelli del server
  // finché il refresh non li include (vedi handleCreateProject).
  const [createdProjects, setCreatedProjects] = useState<
    { id: string; name: string; clientId: string }[]
  >([]);
  const [workspaceIdVal, setWorkspaceIdVal] = useState(
    task.workspaceId ?? "",
  );
  const [startDateVal, setStartDateVal] = useState(dateInput(task.startDate));
  const [dueDateVal, setDueDateVal] = useState(dateInput(task.dueDate));
  const [estimatedHoursVal, setEstimatedHoursVal] = useState(
    task.estimatedHours != null ? String(task.estimatedHours) : "",
  );

  const subtasksPanelRef = useRef<SubtasksPanelHandle>(null);
  // HTML corrente dell'editor di fallback (WS giù); null = mai toccato.
  const fallbackDescriptionRef = useRef<string | null>(null);
  // Token di concorrenza ottimistica per l'autosave: si aggiorna dopo ogni
  // salvataggio riuscito (vedi autoSave) così i salvataggi successivi
  // restano "claim" validi invece di rifiutarsi dopo il primo save.
  const expectedUpdatedAtRef = useRef(task.updatedAt.toISOString());

  const latestRef = useRef({
    taskId: task.id,
    title,
    status: statusVal,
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
      status: statusVal,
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

  useEffect(() => {
    autoSave.reset();
    expectedUpdatedAtRef.current = task.updatedAt.toISOString();
    setTitle(task.title);
    setStatusVal(task.status);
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

  // Cintura oltre al fix alla radice (services/collab/hooks.ts, storeDocument
  // non bumpa più updatedAt per la sola proiezione del contenuto collab): se
  // per qualunque altra via arriva un `task` più fresco di quello con cui è
  // stato preso il token corrente (un altro salvataggio, RefreshOnFocus...),
  // il token segue in avanti. Mai indietro (altrimenti un salvataggio già in
  // volo si ritroverebbe un token più vecchio del proprio) e mai un retry
  // automatico: un conflitto vero resta visibile nel badge "Riprova".
  useEffect(() => {
    const incoming = task.updatedAt.toISOString();
    if (incoming > expectedUpdatedAtRef.current) {
      expectedUpdatedAtRef.current = incoming;
    }
  }, [task.updatedAt]);

  /**
   * Ogni salvataggio invia lo stato completo del form: `saveNow` e `saveSoon`
   * differiscono solo per *quando* parte, mai per cosa mandano.
   */
  const autoSave = useAutoSave<TaskFieldPatch>(async (patch) => {
    const v = { ...latestRef.current, ...patch };
    const fd = new FormData();
    fd.set("id", v.taskId);
    fd.set("title", v.title);
    fd.set("status", v.status);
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
    fd.set("expectedUpdatedAt", expectedUpdatedAtRef.current);
    // In modalità fallback (WS giù) la descrizione NON è persistita dal
    // sidecar: viaggia qui, con l'autosave (readCollabField lato action la
    // include solo se presente). null = fallback mai toccato → non inviare.
    if (fallbackDescriptionRef.current !== null) {
      fd.set("description", fallbackDescriptionRef.current);
    }
    const result = await updateTaskDetailAction({} as TaskDetailState, fd);
    // Niente router.refresh(): i campi mostrati vengono già dallo stato
    // locale (title/statusVal/...), aggiornato subito dopo ogni digitazione —
    // un refresh qui rifarebbe l'intera pagina (14 query) per un'informazione
    // che l'utente vede già sullo schermo. `expectedUpdatedAtRef` resta
    // aggiornato dal risultato dell'azione per i salvataggi successivi.
    if (result.success && result.updatedAt) {
      expectedUpdatedAtRef.current = result.updatedAt;
    }
    return { ok: Boolean(result.success), error: result.error };
  });

  // `saveNow` per le scelte discrete (select, combobox, date, breadcrumb),
  // `saveSoon` per i campi che si scrivono (titolo, ore, descrizione di
  // fallback): salvare a ogni tasto sarebbe una richiesta per carattere.
  const { saveNow, saveSoon } = autoSave;

  const allProjects = useMemo(
    () => (createdProjects.length ? [...projects, ...createdProjects] : projects),
    [projects, createdProjects],
  );

  const filteredProjects = useMemo(
    () =>
      allProjects.filter(
        (p) => p.clientId === clientIdVal || p.id === projectIdVal,
      ),
    [allProjects, clientIdVal, projectIdVal],
  );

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

  /** Crea un progetto per il cliente selezionato e lo assegna al task. */
  async function handleCreateProject(name: string): Promise<boolean> {
    if (!clientIdVal) return false;
    const result = await createProjectInlineAction({ name, clientId: clientIdVal });
    if ("error" in result) {
      toast.error(result.error);
      return false;
    }
    setCreatedProjects((prev) => [...prev, result]);
    setProjectIdVal(result.id);
    // Niente router.refresh(): il nuovo progetto è già nella select locale
    // (createdProjects) e saveNow salva l'assegnazione senza rifare la pagina.
    saveNow({ projectId: result.id });
    toast.success(`Progetto «${result.name}» creato`);
    return true;
  }

  const doneSubtasks = subtasks.filter((s) => s.done).length;
  const taskPath = `/dashboard/task/${task.code ?? task.id}`;

  return (
    <div className="flex flex-1 flex-col lg:min-h-0 lg:overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 md:gap-10 md:px-8">
        <Link
          href={backHref}
          className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden />
          Indietro
        </Link>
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
              ? `${boardBasePath}?workspace=${workspaceIdVal}`
              : undefined,
            client: clientIdVal ? `/dashboard/clienti/${clientIdVal}` : undefined,
            project: projectIdVal ? `/dashboard/progetti/${projectIdVal}` : undefined,
          }}
          onChange={handleBreadcrumbChange}
          onCreateProject={canCreateProject ? handleCreateProject : undefined}
        />
      </div>
      <div className="flex flex-1 flex-col lg:min-h-0 lg:flex-row lg:overflow-hidden">
        {/* ── Colonna sinistra: contenuto + subtask + commenti ──
            Su mobile altezza naturale (niente flex-1: eviterebbe il collasso a
            0 accanto alla sidebar alta); da lg riprende flex-1 + scroll. */}
        <div className="flex min-w-0 flex-col gap-4 px-4 py-4 md:px-8 md:py-6 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          {/* Titolo: textarea invece di input a riga singola, così un
              titolo lungo va a capo (field-sizing-content) invece di
              tagliarsi silenziosamente ai bordi del campo. shrink-0: è figlia
              diretta della colonna flex che scrolla e, con min-h-0 +
              overflow-hidden, sarebbe l'unica a restringersi quando il
              contenuto trabocca, collassando a pochi px. */}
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
            className="min-h-0 shrink-0 resize-none overflow-hidden border-0 px-0 py-1 !text-2xl !font-bold leading-tight shadow-none placeholder:text-muted-foreground/50 focus-visible:ring-0 md:!text-3xl"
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
          />

          <CollapsibleSection
            title={`Subtask${subtasks.length > 0 ? ` (${doneSubtasks}/${subtasks.length})` : ""}`}
            defaultOpen
          >
            <ReadOnlyFieldset>
              <SubtasksPanel ref={subtasksPanelRef} taskId={task.id} subtasks={subtasks} />
            </ReadOnlyFieldset>
          </CollapsibleSection>

          <CollapsibleSection title={`Commenti${comments.length > 0 ? ` (${comments.length})` : ""}`} defaultOpen>
            <CommentsSection
              entityType="task"
              entityId={task.id}
              path={path}
              comments={comments}
              currentUserId={currentUserId}
              canDeleteAny={canDeleteAny}
              canComment={canComment && !readOnly}
            />
          </CollapsibleSection>
        </div>

        {/* ── Sidebar destra: stato + metadata + tempo + note ── */}
        <div className="w-full min-w-0 shrink-0 border-t px-4 py-4 md:px-5 md:py-6 lg:min-h-0 lg:w-[26rem] lg:overflow-y-auto lg:border-t-0">
          <div className="mb-3 px-1">
            <SaveIndicator
              status={autoSave.status}
              error={autoSave.error}
              onRetry={saveNow}
            />
          </div>

          <ReadOnlyNotice className="mb-3 px-1" />
          <ReadOnlyFieldset>
          <div className="flex items-center justify-between gap-2">
            {/* Stato: pill colorata prominente, stile Jira */}
            <Select
              value={statusVal}
              onValueChange={(val) => {
                setStatusVal(val);
                saveNow({ status: val });
              }}
            >
              <SelectTrigger
                className={cn(
                  "h-9 w-fit gap-1.5 rounded-md border px-3 text-sm font-semibold shadow-none",
                  SOFT_TONE_CLASS[statusTone("task", statusVal)],
                )}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="start">
                {STATUSES.map((s) => (
                  <SelectItem key={s.value} value={s.value}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <ConfirmDeleteButton
              id={task.id}
              action={archiveTaskAction}
              title={`Eliminare «${task.title}»?`}
              description="Il task verrà eliminato e tolto dalle liste attive."
              success="Task eliminato"
              redirectTo={backHref}
              size="sm"
            />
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

                <SidebarRow label="Cliente">
                  <Combobox
                    value={clientIdVal}
                    onValueChange={(val) => {
                      setClientIdVal(val);
                      const nextProject = nextProjectId(projectIdVal, val, projects);
                      setProjectIdVal(nextProject);
                      saveNow({ clientId: val, projectId: nextProject });
                    }}
                    options={[
                      { value: "", label: "Nessuno" },
                      ...clients.map((c) => ({ value: c.id, label: c.name })),
                    ]}
                    placeholder="Nessuno"
                    searchPlaceholder="Cerca cliente…"
                    className={sidebarSelectTrigger}
                  />
                </SidebarRow>

                <SidebarRow label="Progetto">
                  <Combobox
                    value={projectIdVal}
                    onValueChange={(val) => {
                      setProjectIdVal(val);
                      saveNow({ projectId: val });
                    }}
                    options={[
                      { value: "", label: "Nessuno" },
                      ...filteredProjects.map((p) => ({ value: p.id, label: p.name })),
                    ]}
                    placeholder="Nessuno"
                    searchPlaceholder="Cerca progetto…"
                    className={sidebarSelectTrigger}
                  />
                </SidebarRow>

                <SidebarRow label="Workspace">
                  <Select
                    value={workspaceIdVal}
                    onValueChange={(val) => {
                      setWorkspaceIdVal(val);
                      saveNow({ workspaceId: val });
                    }}
                  >
                    <SelectTrigger className={sidebarSelectTrigger}>
                      <SelectValue placeholder="Nessuno" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">Nessuno</SelectItem>
                      {workspaces.map((w) => (
                        <SelectItem key={w.id} value={w.id}>
                          {w.name}
                        </SelectItem>
                      ))}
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
              <TaskNotesPanel taskId={task.id} notes={notes} />
            </CollapsibleSection>
          </div>
          </ReadOnlyFieldset>

          <p className="mt-4 px-1 text-xs text-muted-foreground">
            Creato il{" "}
            {formatRome(task.createdAt, { day: "2-digit", month: "short", year: "numeric" })}
            {" · "}
            Aggiornato il{" "}
            {formatRome(task.updatedAt, { day: "2-digit", month: "short", year: "numeric" })}
          </p>
        </div>
      </div>
    </div>
  );
}
