"use client";

import { useReadOnly } from "@/components/read-only/read-only-context";
import { ReadOnlyFieldset } from "@/components/read-only/read-only-fieldset";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDownUp,
  Check,
  CircleDashed,
  Equal,
  Filter,
  Flag,
  GripVertical,
  ListChecks,
  Lock,
  MoreVertical,
  Plus,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";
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
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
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
import { PRIORITY_ICON, statusLabel, statusOptions, statusTone, TASK_TYPE_ICON, TONE_CLASS, TONE_TEXT_CLASS, TONE_FG_CLASS } from "@/lib/status-badge";
import { isTaskOverdue } from "@/lib/task-status";
import { initials, userAvatarStyle } from "@/lib/user-color";
import { StalenessBar } from "../_components/staleness-bar";
import { useEdgeAutoScroll } from "./use-edge-auto-scroll";
import { cn } from "@/lib/utils";
import {
  assignTaskAction,
  createBoardTaskAction,
  moveTaskWorkspaceAction,
  reorderTasksAction,
  updateTaskPriorityAction,
  updateTaskTypeAction,
} from "./actions";
import { PriorityPicker, TypePicker } from "../_components/task-list-row";
import {
  createColumnAction,
  deleteColumnAction,
  renameColumnAction,
  reorderColumnsAction,
  restoreColumnAction,
  setColumnCompletionAction,
  type ColumnRestorePayload,
} from "./column-actions";
import { BoardSyncProvider } from "./board-sync-provider";
import {
  TaskQuickEditDialog,
  type QuickEditPayload,
  type QuickEditTask,
} from "./task-quick-edit-dialog";
import type { CommentData } from "@/modules/comments/comment.types";
import type { SubtaskView } from "@/app/dashboard/_components/subtasks-panel";
import type { TaskNoteView } from "@/app/dashboard/_components/task-notes-panel";
import type { AttachmentView } from "@/app/dashboard/_components/attachment-section";
import type { TimeEntryView } from "@/app/dashboard/_components/task-time-tracking";
import type { KanbanColumnData } from "@/modules/kanban-columns/kanban-column.types";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface KanbanTask {
  id: string;
  code: string | null;
  title: string;
  status: string;
  priority: string;
  type: string | null;
  clientId: string | null;
  clientName: string | null;
  projectId: string | null;
  projectName: string | null;
  assignedToId: string | null;
  assigneeName: string | null;
  dueDate: string | null;
  statusChangedAt: string;
  isPrivate: boolean;
  workspaceId: string | null;
  columnId: string | null;
  sortOrder: number;
  /** Subtask completati / totali (badge "n/m"; 0/0 = nessun subtask). */
  subtasksDone: number;
  subtasksTotal: number;
}

interface NamedRef {
  id: string;
  name: string;
}

interface ProjectRef {
  id: string;
  name: string;
  clientId: string;
}

const UNASSIGNED = "__none__";
/** Sentinel del filtro tipo per i task non classificati (bug/feature). */
const NO_TASK_TYPE = "__none__";
const TASK_TYPE_CHOICES = statusOptions("taskType");
const LONG_PRESS_MS = 250; // attesa prima di "prendere" la card su touch
const MOUSE_DRAG_THRESHOLD = 10; // movimento mouse che avvia il drag
const TOUCH_SCROLL_CANCEL = 10; // movimento touch che annulla il long-press (= scroll)
// Un click rapido può superare MOUSE_DRAG_THRESHOLD (rilascio "in corsa"): entro
// questi limiti il rilascio resta un click (apre il task), non un drop — tanto a
// quella distanza il drop nella stessa posizione sarebbe comunque un no-op.
const CLICK_MAX_MS = 200;
const CLICK_MAX_DIST = 16;

type SortMode = "manual" | "priority" | "dueDate";

const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

/** Ordinamento di visualizzazione: "manual" rispetta il drag & drop (sortOrder). */
function compareTasks(a: KanbanTask, b: KanbanTask, mode: SortMode): number {
  if (mode === "priority") {
    const pa = PRIORITY_RANK[a.priority] ?? 99;
    const pb = PRIORITY_RANK[b.priority] ?? 99;
    if (pa !== pb) return pa - pb;
  } else if (mode === "dueDate") {
    const da = a.dueDate ? new Date(a.dueDate).getTime() : Infinity;
    const db = b.dueDate ? new Date(b.dueDate).getTime() : Infinity;
    if (da !== db) return da - db;
  }
  return a.sortOrder - b.sortOrder;
}

function columnAtPoint(x: number, y: number): string | null {
  const el = document.elementFromPoint(x, y);
  return el?.closest("[data-column]")?.getAttribute("data-column") ?? null;
}

function workspaceAtPoint(x: number, y: number): string | null {
  const el = document.elementFromPoint(x, y);
  return (
    el?.closest("[data-workspace-drop]")?.getAttribute("data-workspace-drop") ??
    null
  );
}

// Indice di inserimento in base alla posizione verticale del puntatore:
// confronta clientY con la mezzeria di ogni card (come nella board note).
function dropIndexAt(selector: string, y: number): number {
  const cards = [...document.querySelectorAll(selector)];
  for (const card of cards) {
    const rect = card.getBoundingClientRect();
    if (y < rect.top + rect.height / 2) return cards.indexOf(card);
  }
  return cards.length;
}

interface DragState {
  taskId: string;
  title: string;
  priority: string;
}

export function KanbanBoard({
  initialTasks,
  columns,
  clients,
  projects = [],
  users = [],
  currentUserId,
  personal = false,
  workspaceId,
  workspaces = [],
  basePath,
  initialProjectId = null,
  selectedTask = null,
  taskComments = [],
  taskSubtasks = [],
  taskNotes = [],
  taskAttachments = [],
  canManageAttachments = false,
  maxUploadBytes,
  taskEntries = [],
  canDeleteAnyComment = false,
  canCreateProject = false,
  canManageColumns = false,
  viewTabs = null,
}: {
  initialTasks: KanbanTask[];
  columns: KanbanColumnData[];
  clients: NamedRef[];
  /** Progetti disponibili, per il selettore progetto (filtrato per cliente) nel modal di modifica. */
  projects?: ProjectRef[];
  /** Utenti disponibili, per il selettore assegnatario nel modal di modifica. */
  users?: NamedRef[];
  currentUserId: string;
  personal?: boolean;
  workspaceId?: string | null;
  workspaces?: NamedRef[];
  basePath: string;
  /** Filtro progetto iniziale (da `?project=`, es. link "Apri in kanban" dalla pagina progetto). */
  initialProjectId?: string | null;
  selectedTask?: QuickEditTask | null;
  taskComments?: CommentData[];
  taskSubtasks?: SubtaskView[];
  taskNotes?: TaskNoteView[];
  taskAttachments?: AttachmentView[];
  canManageAttachments?: boolean;
  /** Limite upload server (`MAX_UPLOAD_BYTES`), inoltrato al quick-edit. */
  maxUploadBytes?: number;
  taskEntries?: TimeEntryView[];
  canDeleteAnyComment?: boolean;
  /** Abilita la creazione al volo di un progetto dal modale task (owner/admin). */
  canCreateProject?: boolean;
  /** Abilita i controlli di gestione colonne (crea/rinomina/elimina/completamento). */
  canManageColumns?: boolean;
  /** Tab Board/Archivio, renderizzate a livello di pagina e passate qui per stare nella stessa barra header. */
  viewTabs?: React.ReactNode;
}) {
  const router = useRouter();
  const [tasks, setTasks] = useState<KanbanTask[]>(initialTasks);

  // Ri-sincronizza lo stato quando il server passa nuovi task (es. cambio
  // workspace via ?workspace=<id>). Senza questo, la board resterebbe sui
  // task del workspace precedente perché useState inizializza una sola volta.
  useEffect(() => {
    setTasks(initialTasks);
  }, [initialTasks]);
  // Colonne in stato locale per il riordino ottimistico via drag (native DnD).
  const [cols, setCols] = useState<KanbanColumnData[]>(columns);
  useEffect(() => {
    setCols(columns);
  }, [columns]);
  // Drag & drop colonne (Pointer Events, stesso meccanismo delle card): id della
  // colonna trascinata (per l'opacità) e colonna sotto il puntatore (per l'evidenziazione).
  const [draggingCol, setDraggingCol] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);
  const colDragRef = useRef<{
    colId: string;
    startX: number;
    startY: number;
    isTouch: boolean;
    pickedUp: boolean;
    timer: number | null;
  } | null>(null);
  // Filtro progetto (da ?project=, es. link "Apri in kanban" dalla pagina
  // progetto): un solo id o nessuno, a differenza degli altri filtri che sono
  // multi-selezione. Vive fuori dal menu "Filtro" perché arriva dall'URL, non
  // da un'interazione dentro la board.
  const [projectFilter, setProjectFilter] = useState<string | null>(
    initialProjectId ?? null,
  );
  useEffect(() => {
    setProjectFilter(initialProjectId ?? null);
  }, [initialProjectId]);
  const [clientFilter, setClientFilter] = useState<Set<string>>(new Set());
  // Progetti scelti dal menu "Filtro" (multi-selezione), in aggiunta al
  // filtro da URL qui sopra: i due si combinano in AND.
  const [projectsFilter, setProjectsFilter] = useState<Set<string>>(new Set());
  const [assigneeFilter, setAssigneeFilter] = useState<Set<string>>(new Set());
  // Solo in modalità personale: sottoinsieme di "private" | "public" (vuoto = tutti).
  const [visibilityFilter, setVisibilityFilter] = useState<Set<string>>(new Set());
  // Bug/feature (+ NO_TASK_TYPE per "senza tipo"), su entrambe le board.
  const [taskTypeFilter, setTaskTypeFilter] = useState<Set<string>>(new Set());
  // Colonna sinistra attiva nel menu "Filtro".
  const [filterCategory, setFilterCategory] = useState<
    "clients" | "projects" | "assignee" | "visibility" | "taskType"
  >("clients");
  // Ricerca testuale dentro la colonna destra del menu "Filtro".
  const [filterSearch, setFilterSearch] = useState("");
  const [search, setSearch] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("manual");
  const [drag, setDrag] = useState<DragState | null>(null);
  const [overColumn, setOverColumn] = useState<string | null>(null);
  // Workspace su cui si sta trascinando una card (per evidenziare il tab).
  const [overWorkspace, setOverWorkspace] = useState<string | null>(null);
  const dragRef = useRef<{
    taskId: string;
    title: string;
    priority: string;
    startX: number;
    startY: number;
    startedAt: number;
    isTouch: boolean;
    pickedUp: boolean;
    canceled: boolean;
    timer: number | null;
  } | null>(null);
  // Ghost di trascinamento: la posizione va aggiornata ad ogni pointermove ma
  // NON deve passare da React state (altrimenti si ri-renderizza l'intera
  // board ad ogni frame). x/y vivono in questo ref e sul nodo DOM del ghost;
  // solo taskId/title/priority (che cambiano raramente) vivono in `drag`.
  const dragPosRef = useRef({ x: 0, y: 0 });
  const ghostRef = useRef<HTMLDivElement>(null);
  const [, startTransition] = useTransition();

  // Contenitore che scorre in orizzontale: durante un trascinamento verso il
  // bordo si muove da solo, così si può portare una card su una colonna fuori
  // schermo senza lasciarla, scorrere e riprenderla.
  const columnsScrollRef = useRef<HTMLDivElement>(null);
  const cardAutoScroll = useEdgeAutoScroll(columnsScrollRef, (x, y) => {
    const ws = workspaceAtPoint(x, y);
    setOverWorkspace(ws && ws !== workspaceId ? ws : null);
    setOverColumn(ws ? null : columnAtPoint(x, y));
  });
  const colAutoScroll = useEdgeAutoScroll(columnsScrollRef, (x, y) => {
    setOverCol(columnAtPoint(x, y));
  });

  // ── Modal di modifica rapida (client-driven) ─────────────────────────────
  // Apertura/chiusura NON navigano più via RSC: prima ogni click faceva un
  // router.push(?task=) che ri-eseguiva l'intero Server Component (re-fetch di
  // tutta la board + possibile flash dello scheletro di loading.tsx). Ora il
  // payload del task vive in stato client e l'URL ?task= si sincronizza in modo
  // "shallow" via History API — deep-link, "Copia link" e Indietro restano
  // funzionanti, ma senza round-trip né re-render della board.
  const [modal, setModal] = useState<QuickEditPayload | null>(() =>
    selectedTask
      ? {
          task: selectedTask,
          comments: taskComments,
          subtasks: taskSubtasks,
          notes: taskNotes,
          attachments: taskAttachments,
          entries: taskEntries,
        }
      : null,
  );
  // Payload già caricati (chiave = task id): riaprire un task è istantaneo.
  const detailCache = useRef<Map<string, QuickEditPayload>>(new Map());
  // Richieste in volo (chiave = ref): hover + pointerdown + click possono
  // chiamare fetchDetail per lo stesso task prima che la prima risposta arrivi
  // — condividendo la stessa promise si evita di sparare 3 richieste identiche.
  const inFlight = useRef<Map<string, Promise<QuickEditPayload | null>>>(new Map());
  // Popolato da BoardSyncProvider (onExpectOwnBumpReady): da chiamare subito
  // prima di ogni mutation che tocca la board, così il bump SSE che ne è
  // l'eco non fa un secondo router.refresh() (la card è già aggiornata in
  // modo ottimistico). No-op finché il provider non è montato.
  const expectOwnBumpRef = useRef<() => void>(() => {});
  // Id/ref del task in apertura: scarta le risposte fetch tardive quando nel
  // frattempo si è chiuso o si è passati ad un altro task.
  const openingRef = useRef<string | null>(selectedTask?.id ?? null);
  // Specchio di `modal`/`tasks` per il listener popstate (closure stabile).
  const modalRef = useRef(modal);
  modalRef.current = modal;
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;

  // Seed della cache col payload del deep-link, così chiudere e riaprire lo
  // stesso task (o tornarci con Avanti/Indietro) non rifà la fetch.
  useEffect(() => {
    if (selectedTask) {
      detailCache.current.set(selectedTask.id, {
        task: selectedTask,
        comments: taskComments,
        subtasks: taskSubtasks,
        notes: taskNotes,
        attachments: taskAttachments,
        entries: taskEntries,
      });
    }
    // Solo al mount (stato iniziale dal server): le aperture successive sono client.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const boardHref = useCallback(() => {
    const params = new URLSearchParams();
    if (workspaceId) params.set("workspace", workspaceId);
    if (projectFilter) params.set("project", projectFilter);
    const qs = params.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  }, [workspaceId, basePath, projectFilter]);

  // Carica il payload del modal via API (una sola query mirata, non tutta la
  // board). Usa e popola la cache. `ref` = code o id (getTask risolve entrambi).
  const fetchDetail = useCallback(
    (ref: string): Promise<QuickEditPayload | null> => {
      const cached = detailCache.current.get(ref);
      if (cached) return Promise.resolve(cached);
      const pending = inFlight.current.get(ref);
      if (pending) return pending;
      const promise = (async () => {
        try {
          const res = await fetch(
            `/api/v1/tasks/${encodeURIComponent(ref)}/quick-edit`,
            { headers: { accept: "application/json" } },
          );
          if (!res.ok) return null;
          const body = (await res.json()) as { data: QuickEditPayload };
          // Indicizza sia per la ref richiesta (può essere un code) sia per id.
          detailCache.current.set(ref, body.data);
          detailCache.current.set(body.data.task.id, body.data);
          return body.data;
        } catch {
          return null;
        } finally {
          inFlight.current.delete(ref);
        }
      })();
      inFlight.current.set(ref, promise);
      return promise;
    },
    [],
  );

  /**
   * Scarta dalla cache il payload di un task. Va tolto sotto *entrambe* le
   * chiavi con cui può esserci finito — id e code — altrimenti riaprendo il
   * task dal suo link (che usa il code) si continuerebbe a servire la copia
   * vecchia.
   */
  const invalidateDetail = useCallback((task: { id: string; code: string | null }) => {
    for (const key of [task.id, task.code]) {
      if (!key) continue;
      detailCache.current.delete(key);
      inFlight.current.delete(key);
    }
  }, []);

  /**
   * Ricarica il payload del task aperto. Serve dopo ogni mutation fatta dentro
   * il modal: il modal vive in stato client, quindi il `router.refresh()` che
   * riallinea la board non lo tocca e i conteggi in testa alle sezioni
   * (subtask, commenti, note, allegati) resterebbero quelli di prima.
   */
  const reloadDetail = useCallback(
    async (task: { id: string; code: string | null }) => {
      invalidateDetail(task);
      const payload = await fetchDetail(task.id);
      // Scartata se nel frattempo il modal è stato chiuso o si è cambiato task.
      if (payload && openingRef.current === payload.task.id) setModal(payload);
    },
    [fetchDetail, invalidateDetail],
  );

  // Precarica il payload (hover/pointerdown) così al click è già pronto.
  const prefetchDetail = useCallback(
    (ref: string) => {
      if (detailCache.current.has(ref)) return;
      void fetchDetail(ref);
    },
    [fetchDetail],
  );

  const clientName = useMemo(
    () => new Map(clients.map((c) => [c.id, c.name])),
    [clients],
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (projectFilter && t.projectId !== projectFilter) return false;
      if (clientFilter.size > 0 && !(t.clientId && clientFilter.has(t.clientId)))
        return false;
      if (projectsFilter.size > 0 && !(t.projectId && projectsFilter.has(t.projectId)))
        return false;
      if (personal) {
        if (visibilityFilter.size > 0) {
          const kind = t.isPrivate ? "private" : "public";
          if (!visibilityFilter.has(kind)) return false;
        }
      } else if (assigneeFilter.size > 0) {
        const matches = t.assignedToId
          ? assigneeFilter.has(t.assignedToId)
          : assigneeFilter.has(UNASSIGNED);
        if (!matches) return false;
      }
      if (taskTypeFilter.size > 0) {
        const kind = t.type ?? NO_TASK_TYPE;
        if (!taskTypeFilter.has(kind)) return false;
      }
      if (q) {
        const hay = `${t.title} ${t.code ?? ""} ${t.clientName ?? ""} ${t.projectName ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    tasks,
    projectFilter,
    clientFilter,
    projectsFilter,
    assigneeFilter,
    visibilityFilter,
    taskTypeFilter,
    personal,
    search,
  ]);

  /** Nome del progetto filtrato, per il chip: dai task caricati, altrimenti
   * un'etichetta generica (la board può non avere task di quel progetto in
   * questo workspace — il chip resta comunque, a spiegare perché è vuota). */
  const projectFilterName = useMemo(() => {
    if (!projectFilter) return null;
    return tasks.find((t) => t.projectId === projectFilter)?.projectName ?? "Progetto";
  }, [tasks, projectFilter]);

  // Toglie il filtro progetto e ?project= dall'URL, mantenendo gli altri
  // parametri (workspace, task, view) — a differenza di boardHref/taskHref
  // qui la navigazione è "vera" (router.replace), non history diretta: la
  // rimozione del filtro deve rifare il giro dal server come un cambio di
  // querystring qualunque.
  const clearProjectFilter = useCallback(() => {
    setProjectFilter(null);
    const params = new URLSearchParams(window.location.search);
    params.delete("project");
    const qs = params.toString();
    router.replace(`${basePath}${qs ? `?${qs}` : ""}`);
  }, [basePath, router]);

  function toggleClient(id: string) {
    setClientFilter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleProject(id: string) {
    setProjectsFilter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAssignee(id: string) {
    setAssigneeFilter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleVisibility(value: string) {
    setVisibilityFilter((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  }

  function toggleTaskType(value: string) {
    setTaskTypeFilter((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  }

  // Drop di un task in una colonna: costruisce l'ordine finale della colonna di
  // destinazione (rimuove il task trascinato e lo reinserisce all'indice del
  // punto di rilascio) e lo persiste. Unifica riordino nella stessa colonna e
  // spostamento tra colonne (entrambi sono un riordino della colonna di arrivo).
  const dropTaskInColumn = useCallback(
    (taskId: string, targetColumnId: string, clientY: number) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;
      const prev = tasks;
      // Indice calcolato sui DOM node correnti della colonna (incluso, se già
      // qui, il task trascinato — lo splice sotto lo esclude comunque).
      const index = dropIndexAt(
        `[data-column="${targetColumnId}"] [data-task-id]`,
        clientY,
      );
      const ids = tasks
        .filter((t) => t.columnId === targetColumnId && t.id !== taskId)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((t) => t.id);
      const clamped = Math.max(0, Math.min(index, ids.length));
      ids.splice(clamped, 0, taskId);

      // Nessun cambiamento reale (stessa colonna, stesso ordine): evita la scrittura.
      const before = prev
        .filter((t) => t.columnId === targetColumnId)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((t) => t.id);
      if (
        task.columnId === targetColumnId &&
        before.length === ids.length &&
        before.every((id, i) => id === ids[i])
      ) {
        return;
      }

      const orderMap = new Map(ids.map((id, i) => [id, i]));
      setTasks((ts) =>
        ts.map((t) => {
          if (t.id === taskId) {
            return {
              ...t,
              columnId: targetColumnId,
              sortOrder: orderMap.get(t.id) ?? t.sortOrder,
              statusChangedAt:
                t.columnId !== targetColumnId
                  ? new Date().toISOString()
                  : t.statusChangedAt,
            };
          }
          if (t.columnId === targetColumnId && orderMap.has(t.id)) {
            return { ...t, sortOrder: orderMap.get(t.id)! };
          }
          return t;
        }),
      );
      startTransition(async () => {
        expectOwnBumpRef.current();
        const res = await reorderTasksAction(targetColumnId, ids);
        if (!res.ok) {
          setTasks(prev);
          toast.error(res.error);
        }
      });
    },
    [tasks],
  );

  // Sposta un task in un altro workspace (drag della card su un tab in alto).
  // Il task lascia la board corrente, quindi lo rimuoviamo in modo ottimistico.
  const moveToWorkspace = useCallback(
    (taskId: string, targetWorkspaceId: string) => {
      if (targetWorkspaceId === workspaceId) return;
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;
      const prev = tasks;
      setTasks((ts) => ts.filter((t) => t.id !== taskId));
      startTransition(async () => {
        expectOwnBumpRef.current();
        const res = await moveTaskWorkspaceAction(taskId, targetWorkspaceId);
        if (!res.ok) {
          setTasks(prev);
          toast.error(res.error);
        } else {
          toast.success("Task spostato di workspace");
        }
      });
    },
    [tasks, workspaceId],
  );

  function quickAdd(columnId: string, title: string) {
    const trimmed = title.trim();
    if (!trimmed) return;
    // Pre-compila cliente/assegnatario se c'è un singolo filtro attivo.
    const clientId = clientFilter.size === 1 ? [...clientFilter][0] : undefined;
    const singleAssignee =
      assigneeFilter.size === 1 ? [...assigneeFilter][0] : undefined;
    const assignedToId =
      singleAssignee && singleAssignee !== UNASSIGNED ? singleAssignee : undefined;
    startTransition(async () => {
      expectOwnBumpRef.current();
      const res = await createBoardTaskAction({
        title: trimmed,
        columnId,
        clientId,
        assignedToId: personal ? undefined : assignedToId,
        // Sulla board personale i task creati sono privati di default.
        isPrivate: personal,
        workspaceId: workspaceId ?? undefined,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const t = res.task;
      setTasks((ts) => [
        ...ts,
        {
          id: t.id,
          code: t.code,
          title: t.title,
          status: t.status,
          priority: t.priority,
          type: t.type,
          clientId: t.clientId,
          clientName: t.clientId ? (clientName.get(t.clientId) ?? null) : null,
          projectId: t.projectId,
          // La quick-add non imposta mai un progetto: nessuna lista progetti
          // disponibile qui da cui risolvere il nome in ottimistico.
          projectName: null,
          assignedToId: t.assignedToId,
          assigneeName: null,
          dueDate: t.dueDate,
          statusChangedAt: new Date().toISOString(),
          isPrivate: t.isPrivate,
          workspaceId: t.workspaceId,
          columnId: t.columnId,
          sortOrder: t.sortOrder,
          subtasksDone: 0,
          subtasksTotal: 0,
        },
      ]);
    });
  }

  // ── Gestione colonne ─────────────────────────────────────────────────────
  const renameColumn = useCallback(
    (id: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      startTransition(async () => {
        expectOwnBumpRef.current();
        const res = await renameColumnAction(id, trimmed);
        if (!res.ok) toast.error(res.error);
        else router.refresh();
      });
    },
    [router],
  );

  const deleteColumn = useCallback(
    (id: string, name: string) => {
      startTransition(async () => {
        expectOwnBumpRef.current();
        const res = await deleteColumnAction(id);
        if (!res.ok) {
          toast.error(res.error);
          return;
        }
        router.refresh();
        const restore: ColumnRestorePayload = res.restore;
        toast.success(`Colonna «${name}» eliminata`, {
          duration: 8000,
          action: {
            label: "Annulla",
            onClick: () => {
              startTransition(async () => {
                expectOwnBumpRef.current();
                const undo = await restoreColumnAction(restore);
                if (!undo.ok) toast.error(undo.error);
                else {
                  toast.success("Colonna ripristinata");
                  router.refresh();
                }
              });
            },
          },
        });
      });
    },
    [router],
  );

  const toggleColumnCompletion = useCallback(
    (id: string, next: boolean) => {
      startTransition(async () => {
        expectOwnBumpRef.current();
        const res = await setColumnCompletionAction(id, next);
        if (!res.ok) toast.error(res.error);
        else router.refresh();
      });
    },
    [router],
  );

  const createColumn = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed || !workspaceId) return;
      startTransition(async () => {
        expectOwnBumpRef.current();
        const res = await createColumnAction(workspaceId, trimmed);
        if (!res.ok) {
          toast.error(res.error);
          return;
        }
        if (res.columnId) setRevealColumnId(res.columnId);
        router.refresh();
      });
    },
    [router, workspaceId],
  );

  // Colonna appena creata da portare in vista appena il refresh la consegna.
  // Sotto md lo scroll è agganciato (snap-mandatory) e resta sul riquadro
  // «Aggiungi colonna», che la nuova colonna spinge a destra: senza questo la
  // colonna nasce fuori schermo, a sinistra, e sembra non essere stata creata.
  const [revealColumnId, setRevealColumnId] = useState<string | null>(null);
  useEffect(() => {
    if (!revealColumnId) return;
    const el = Array.from(
      columnsScrollRef.current?.querySelectorAll<HTMLElement>("[data-column]") ?? [],
    ).find((c) => c.dataset.column === revealColumnId);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "start" });
    setRevealColumnId(null);
  }, [revealColumnId, cols]);

  // Riordina le colonne (drag dell'header): sposta `fromId` alla posizione di
  // `toId`. Aggiornamento ottimistico + rollback su errore.
  const reorderColumn = useCallback(
    (fromId: string, toId: string) => {
      if (!workspaceId || fromId === toId) return;
      const fromIdx = cols.findIndex((c) => c.id === fromId);
      const toIdx = cols.findIndex((c) => c.id === toId);
      if (fromIdx < 0 || toIdx < 0) return;
      const next = [...cols];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      const prev = cols;
      setCols(next);
      startTransition(async () => {
        expectOwnBumpRef.current();
        const res = await reorderColumnsAction(
          workspaceId,
          next.map((c) => c.id),
        );
        if (!res.ok) {
          setCols(prev);
          toast.error(res.error);
        }
      });
    },
    [cols, workspaceId],
  );

  // Drag & drop delle colonne via Pointer Events, stesso schema mouse/touch
  // usato per le card (soglia mouse, long-press touch) — sostituisce l'HTML5
  // native DnD per uniformità (nessun ghost dedicato: la colonna trascinata
  // resta al suo posto con opacità ridotta).
  const onColGripPointerDown = useCallback(
    (e: React.PointerEvent, colId: string) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const isTouch = e.pointerType !== "mouse";
      const d = {
        colId,
        startX: e.clientX,
        startY: e.clientY,
        isTouch,
        pickedUp: false,
        timer: null as number | null,
      };
      colDragRef.current = d;
      let canceled = false;

      const pickUp = () => {
        d.pickedUp = true;
        setDraggingCol(colId);
      };

      if (isTouch) {
        d.timer = window.setTimeout(() => {
          d.timer = null;
          if (!canceled) pickUp();
        }, LONG_PRESS_MS);
      }

      const handleMove = (ev: PointerEvent) => {
        const cur = colDragRef.current;
        if (!cur) return;
        const dist = Math.hypot(ev.clientX - cur.startX, ev.clientY - cur.startY);
        if (!cur.pickedUp) {
          if (cur.isTouch) {
            if (dist > TOUCH_SCROLL_CANCEL && cur.timer) {
              canceled = true;
              clearTimeout(cur.timer);
              cur.timer = null;
            }
            return;
          }
          if (dist < MOUSE_DRAG_THRESHOLD) return;
          cur.pickedUp = true;
          ev.preventDefault();
          setDraggingCol(colId);
          setOverCol(columnAtPoint(ev.clientX, ev.clientY));
          return;
        }
        ev.preventDefault();
        setOverCol(columnAtPoint(ev.clientX, ev.clientY));
        colAutoScroll.update(ev.clientX, ev.clientY);
      };

      const handleUp = (ev: PointerEvent) => {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleUp);
        const cur = colDragRef.current;
        colDragRef.current = null;
        if (cur?.timer) clearTimeout(cur.timer);
        colAutoScroll.stop();
        setDraggingCol(null);
        setOverCol(null);
        if (cur?.pickedUp) {
          const target = columnAtPoint(ev.clientX, ev.clientY);
          if (target && target !== colId) reorderColumn(colId, target);
        }
      };

      window.addEventListener("pointermove", handleMove, { passive: false });
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleUp);
    },
    [reorderColumn, colAutoScroll],
  );

  // Drag & drop unificato (mouse + touch) tramite Pointer Events.
  // Mouse: il drag parte appena si supera la soglia di movimento.
  // Touch: serve un long-press per "prendere" la card (così lo scroll resta
  // libero); un tocco breve senza trascinamento apre la modifica.
  // Aggiorna la posizione del ghost sul DOM senza passare da React state.
  const moveGhostTo = useCallback((x: number, y: number) => {
    dragPosRef.current = { x, y };
    if (ghostRef.current) {
      ghostRef.current.style.left = `${x - 120}px`;
      ghostRef.current.style.top = `${y - 16}px`;
    }
  }, []);

  // Apre il modal di modifica rapida (via ?task=<code|id>, mantenendo il
  // workspace e l'eventuale filtro progetto correnti nell'URL — altrimenti
  // aprire un task da una board filtrata perderebbe il filtro alla chiusura).
  // Condivisa tra apertura via click/tap e apertura via tastiera (Invio/Spazio
  // sulla card).
  const taskHref = useCallback(
    (task: KanbanTask) => {
      const taskRef = task.code ?? task.id;
      const params = new URLSearchParams();
      if (workspaceId) params.set("workspace", workspaceId);
      if (projectFilter) params.set("project", projectFilter);
      params.set("task", taskRef);
      return `${basePath}?${params.toString()}`;
    },
    [workspaceId, basePath, projectFilter],
  );

  // Apre il modal per un task della board. `pushUrl` distingue l'apertura da
  // interazione (aggiunge una entry di history: Indietro chiude) da quella
  // pilotata da popstate (URL già cambiato dal browser).
  const openTask = useCallback(
    (task: KanbanTask, pushUrl = true) => {
      openingRef.current = task.id;
      if (pushUrl) window.history.pushState(null, "", taskHref(task));
      const cached = detailCache.current.get(task.id);
      if (cached) {
        setModal(cached);
        return;
      }
      void fetchDetail(task.id).then((payload) => {
        // Scartata se nel frattempo si è chiuso o si è cambiato task.
        if (openingRef.current !== task.id) return;
        if (!payload) {
          toast.error("Impossibile aprire il task");
          openingRef.current = null;
          window.history.replaceState(null, "", boardHref());
          return;
        }
        setModal(payload);
      });
    },
    [taskHref, fetchDetail, boardHref],
  );

  const closeTask = useCallback(() => {
    // Alla chiusura il payload in cache va buttato: dentro il modal si può
    // aver cambiato qualunque cosa e la cache non deve mai servire dati più
    // vecchi dell'ultima modifica. Invalidare qui, invece di elencare le
    // mutation da cui difendersi, tiene la cosa corretta anche per i pannelli
    // che verranno aggiunti in futuro; il riaggancio costa una fetch, che il
    // prefetch al passaggio del mouse rende comunque impercettibile.
    const aperto = modalRef.current?.task;
    if (aperto) invalidateDetail(aperto);
    openingRef.current = null;
    setModal(null);
    // Rimuove ?task dall'URL senza round-trip; replaceState (non push) così
    // Indietro dopo la chiusura non riapre il task.
    window.history.replaceState(null, "", boardHref());
  }, [boardHref, invalidateDetail]);

  // Sincronizza il modal con la history (Indietro/Avanti). L'apertura da click
  // usa pushState: Indietro rimuove ?task e questo handler chiude il modal.
  useEffect(() => {
    function onPopState() {
      const ref = new URLSearchParams(window.location.search).get("task");
      if (!ref) {
        openingRef.current = null;
        setModal(null);
        return;
      }
      const cur = modalRef.current;
      if (cur && (cur.task.id === ref || cur.task.code === ref)) return; // già aperto
      const onBoard = tasksRef.current.find((x) => x.id === ref || x.code === ref);
      if (onBoard) {
        openTask(onBoard, false);
        return;
      }
      // Task non presente sulla board corrente: caricalo per ref e aprilo.
      openingRef.current = ref;
      void fetchDetail(ref).then((payload) => {
        if (openingRef.current !== ref) return;
        if (payload) {
          openingRef.current = payload.task.id;
          setModal(payload);
        }
      });
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [openTask, fetchDetail]);

  const { readOnly } = useReadOnly();
  const onCardPointerDown = useCallback(
    (e: React.PointerEvent, task: KanbanTask) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      // Precarica il payload del task (client fetch → cache): se il gesto
      // finisce in un click, il dialog si apre all'istante senza attese.
      prefetchDetail(task.id);
      const isTouch = e.pointerType !== "mouse";
      const d = {
        taskId: task.id,
        title: task.title,
        priority: task.priority,
        startX: e.clientX,
        startY: e.clientY,
        startedAt: Date.now(),
        isTouch,
        pickedUp: false,
        canceled: false,
        timer: null as number | null,
      };
      dragRef.current = d;

      const pickUp = (x: number, y: number) => {
        // Sola lettura: la card si apre ma non si trascina.
        if (readOnly) return;
        d.pickedUp = true;
        if (isTouch && typeof navigator !== "undefined" && navigator.vibrate) {
          navigator.vibrate(10);
        }
        setOverColumn(columnAtPoint(x, y));
        dragPosRef.current = { x, y };
        setDrag({ taskId: d.taskId, title: d.title, priority: d.priority });
      };

      if (isTouch) {
        d.timer = window.setTimeout(() => {
          d.timer = null;
          if (!d.canceled) pickUp(d.startX, d.startY);
        }, LONG_PRESS_MS);
      }

      const handleMove = (ev: PointerEvent) => {
        const cur = dragRef.current;
        if (!cur) return;
        const dist = Math.hypot(ev.clientX - cur.startX, ev.clientY - cur.startY);
        if (!cur.pickedUp) {
          if (cur.isTouch) {
            // Movimento prima del long-press = scroll: annulla il pickup.
            if (dist > TOUCH_SCROLL_CANCEL && cur.timer) {
              cur.canceled = true;
              clearTimeout(cur.timer);
              cur.timer = null;
            }
            return; // lascia scorrere nativamente
          }
          if (dist < MOUSE_DRAG_THRESHOLD || readOnly) return;
          cur.pickedUp = true;
          ev.preventDefault();
          const ws = workspaceAtPoint(ev.clientX, ev.clientY);
          setOverWorkspace(ws && ws !== workspaceId ? ws : null);
          setOverColumn(ws ? null : columnAtPoint(ev.clientX, ev.clientY));
          dragPosRef.current = { x: ev.clientX, y: ev.clientY };
          setDrag({ taskId: cur.taskId, title: cur.title, priority: cur.priority });
          return;
        }
        ev.preventDefault();
        const ws = workspaceAtPoint(ev.clientX, ev.clientY);
        setOverWorkspace(ws && ws !== workspaceId ? ws : null);
        setOverColumn(ws ? null : columnAtPoint(ev.clientX, ev.clientY));
        moveGhostTo(ev.clientX, ev.clientY);
        cardAutoScroll.update(ev.clientX, ev.clientY);
      };

      const handleUp = (ev: PointerEvent) => {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleUp);
        const cur = dragRef.current;
        dragRef.current = null;
        if (cur?.timer) clearTimeout(cur.timer);
        cardAutoScroll.stop();
        setDrag(null);
        setOverColumn(null);
        setOverWorkspace(null);
        if (!cur) return;
        // Click "in corsa" col mouse: rilascio rapido e vicino al punto di
        // partenza. Il drag può essere tecnicamente partito (soglia superata),
        // ma l'intento è un click: senza questa conversione l'apertura viene
        // inghiottita e il task sembra non rispondere.
        const flickClick =
          cur.pickedUp &&
          !cur.isTouch &&
          Date.now() - cur.startedAt < CLICK_MAX_MS &&
          Math.hypot(ev.clientX - cur.startX, ev.clientY - cur.startY) < CLICK_MAX_DIST;
        if (cur.pickedUp && !flickClick) {
          // Priorità: rilascio su un tab workspace → sposta di workspace.
          const ws = workspaceAtPoint(ev.clientX, ev.clientY);
          if (ws && ws !== workspaceId) {
            moveToWorkspace(cur.taskId, ws);
            return;
          }
          const col = columnAtPoint(ev.clientX, ev.clientY);
          if (col) dropTaskInColumn(cur.taskId, col, ev.clientY);
        } else if (!cur.canceled) {
          // Tocco/click senza trascinamento → apri il modal di modifica rapida.
          const task = tasks.find((t) => t.id === cur.taskId);
          if (task) openTask(task);
        }
      };

      window.addEventListener("pointermove", handleMove, { passive: false });
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleUp);
    },
    [
      tasks,
      workspaceId,
      dropTaskInColumn,
      moveToWorkspace,
      moveGhostTo,
      openTask,
      prefetchDetail,
      cardAutoScroll,
      readOnly,
    ],
  );

  const handleAssign = useCallback(
    (taskId: string, userId: string) => {
      const prev = tasks;
      const user = users.find((u) => u.id === userId) ?? null;
      setTasks((ts) =>
        ts.map((tt) =>
          tt.id === taskId
            ? { ...tt, assignedToId: userId || null, assigneeName: user?.name ?? null }
            : tt,
        ),
      );
      startTransition(async () => {
        expectOwnBumpRef.current();
        const res = await assignTaskAction(taskId, userId);
        if (!res.ok) {
          setTasks(prev);
          toast.error(res.error);
        }
      });
    },
    [tasks, users],
  );

  const handleChangePriority = useCallback(
    (taskId: string, priority: string) => {
      const prev = tasks;
      setTasks((ts) =>
        ts.map((tt) => (tt.id === taskId ? { ...tt, priority } : tt)),
      );
      startTransition(async () => {
        expectOwnBumpRef.current();
        const res = await updateTaskPriorityAction(taskId, priority);
        if (!res.ok) {
          setTasks(prev);
          toast.error(res.error);
        }
      });
    },
    [tasks],
  );

  const handleChangeType = useCallback(
    (taskId: string, type: string | null) => {
      const prev = tasks;
      setTasks((ts) =>
        ts.map((tt) => (tt.id === taskId ? { ...tt, type } : tt)),
      );
      startTransition(async () => {
        expectOwnBumpRef.current();
        const res = await updateTaskTypeAction(taskId, type ?? "");
        if (!res.ok) {
          setTasks(prev);
          toast.error(res.error);
        }
      });
    },
    [tasks],
  );

  // Cursore globale "manina che afferra" mentre si trascina una card o una
  // colonna: i cursor per-elemento (es. pointer delle card) vincerebbero sul
  // body, quindi la regola in globals.css usa un data-attribute + !important.
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (!drag && draggingCol === null) return;
    document.body.setAttribute("data-board-dragging", "");
    return () => document.body.removeAttribute("data-board-dragging");
  }, [drag, draggingCol]);

  // Evidenzia il tab workspace sotto il puntatore durante un drag. Lo facciamo
  // in modo imperativo perché la WorkspaceBar è un componente sorella: così
  // resta disaccoppiata (le basta esporre data-workspace-drop).
  useEffect(() => {
    if (typeof document === "undefined") return;
    const tabs = document.querySelectorAll<HTMLElement>("[data-workspace-drop]");
    tabs.forEach((el) => {
      el.classList.toggle(
        "ring-2",
        el.getAttribute("data-workspace-drop") === overWorkspace,
      );
      el.classList.toggle(
        "ring-primary",
        el.getAttribute("data-workspace-drop") === overWorkspace,
      );
    });
  }, [overWorkspace]);

  const activeFilters =
    clientFilter.size > 0 ||
    projectsFilter.size > 0 ||
    assigneeFilter.size > 0 ||
    visibilityFilter.size > 0 ||
    taskTypeFilter.size > 0 ||
    search.trim() !== "";

  // Progetti elencati nel menu: con clienti scelti, solo i loro (e quelli già
  // spuntati, per poterli togliere).
  const filterProjects = projects.filter(
    (p) => clientFilter.size === 0 || clientFilter.has(p.clientId) || projectsFilter.has(p.id),
  );

  // Categorie del menu "Filtro": Clienti, Progetti + (Visibilità sulla board personale,
  // Assegnatario su quella di team) + Tipo (bug/feature, entrambe le board).
  const filterCategories: {
    id: typeof filterCategory;
    label: string;
    count: number;
  }[] = [
    { id: "clients", label: "Clienti", count: clientFilter.size },
    { id: "projects", label: "Progetti", count: projectsFilter.size },
    personal
      ? { id: "visibility", label: "Visibilità", count: visibilityFilter.size }
      : { id: "assignee", label: "Assegnatario", count: assigneeFilter.size },
    { id: "taskType", label: "Tipo", count: taskTypeFilter.size },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden">
      {workspaceId ? (
        <BoardSyncProvider
          workspaceId={workspaceId}
          deferWhile={() => !!dragRef.current?.pickedUp || draggingCol !== null}
          onExpectOwnBumpReady={(fn) => {
            expectOwnBumpRef.current = fn;
          }}
        />
      ) : null}
      {/* Barra strumenti. Da lg: due gruppi ai lati. Sotto lg i gruppi sono
          `contents` e i controlli, riordinati con `order-*`, vanno su due
          righe compatte (ricerca e filtro; vista, "a me" e ordinamento):
          impilati com'erano prima occupavano metà dello schermo del telefono. */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 py-3 lg:flex-nowrap lg:justify-between lg:gap-3">
        <div className="contents lg:flex lg:min-w-0 lg:flex-wrap lg:items-center lg:gap-3">
          <div className="relative order-1 min-w-0 flex-1 lg:order-none lg:flex-none">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cerca task…"
              aria-label="Cerca task"
              className="h-9 w-full pl-7 lg:w-40"
            />
          </div>
          {/* A capo forzato dopo ricerca e filtro, solo sotto lg. */}
          <div aria-hidden className="order-3 h-0 basis-full lg:hidden" />
          <div className="order-4 lg:order-none">{viewTabs}</div>
          <div className="hidden h-5 w-px shrink-0 bg-border lg:block" />
          <DropdownMenu
            onOpenChange={(open) => {
              if (open) {
                setFilterCategory("clients");
                setFilterSearch("");
              }
            }}
          >
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="order-2 lg:order-none">
                <Filter className="h-4 w-4" />
                <span className="sr-only sm:not-sr-only">Filtro</span>
                {(() => {
                  const total =
                    clientFilter.size +
                    projectsFilter.size +
                    (personal ? visibilityFilter.size : assigneeFilter.size) +
                    taskTypeFilter.size;
                  return total > 0 ? ` (${total})` : "";
                })()}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              collisionPadding={8}
              className="flex w-96 flex-col p-0"
            >
              <div className="flex">
                {/* Colonna sinistra: categorie di filtro */}
                <div className="w-32 shrink-0 border-r p-2">
                  {filterCategories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => { setFilterCategory(cat.id); setFilterSearch(""); }}
                      className={cn(
                        "flex w-full items-center justify-between gap-1 rounded-sm px-3 py-1.5 text-sm hover:bg-accent",
                        filterCategory === cat.id && "bg-accent font-medium",
                      )}
                    >
                      {cat.label}
                      {cat.count > 0 ? (
                        <span className="text-xs text-muted-foreground">{cat.count}</span>
                      ) : null}
                    </button>
                  ))}
                </div>

                {/* Colonna destra: ricerca + dettaglio della categoria selezionata */}
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="p-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        value={filterSearch}
                        onChange={(e) => setFilterSearch(e.target.value)}
                        // La typeahead del DropdownMenu ruberebbe il focus a ogni lettera.
                        onKeyDown={(e) => {
                          if (e.key !== "Escape") e.stopPropagation();
                        }}
                        placeholder={
                          filterCategory === "clients"
                            ? "Cerca cliente…"
                            : filterCategory === "projects"
                              ? "Cerca progetto…"
                              : filterCategory === "visibility"
                              ? "Cerca visibilità…"
                              : filterCategory === "taskType"
                                ? "Cerca tipo…"
                                : "Cerca assegnatario…"
                        }
                        aria-label="Cerca nel filtro"
                        className="h-8 pl-7 text-sm"
                      />
                    </div>
                  </div>
                  <div className="max-h-72 overflow-y-auto px-2 pb-2">
                    {filterCategory === "clients" ? (
                      (() => {
                        const filteredClients = clients.filter((c) =>
                          c.name.toLowerCase().includes(filterSearch.toLowerCase()),
                        );
                        return filteredClients.length === 0 ? (
                          <div className="px-3 py-2 text-sm text-muted-foreground">
                            Nessun cliente
                          </div>
                        ) : (
                          filteredClients.map((c) => (
                            <DropdownMenuCheckboxItem
                              key={c.id}
                              checked={clientFilter.has(c.id)}
                              onCheckedChange={() => toggleClient(c.id)}
                              onSelect={(e) => e.preventDefault()}
                              className="py-1.5 text-sm"
                            >
                              {c.name}
                            </DropdownMenuCheckboxItem>
                          ))
                        );
                      })()
                    ) : filterCategory === "projects" ? (
                      (() => {
                        const shown = filterProjects.filter((p) =>
                          p.name.toLowerCase().includes(filterSearch.toLowerCase()),
                        );
                        return shown.length === 0 ? (
                          <div className="px-3 py-2 text-sm text-muted-foreground">
                            Nessun progetto
                          </div>
                        ) : (
                          shown.map((p) => (
                            <DropdownMenuCheckboxItem
                              key={p.id}
                              checked={projectsFilter.has(p.id)}
                              onCheckedChange={() => toggleProject(p.id)}
                              onSelect={(e) => e.preventDefault()}
                              className="py-1.5 text-sm"
                            >
                              {p.name}
                            </DropdownMenuCheckboxItem>
                          ))
                        );
                      })()
                    ) : filterCategory === "visibility" ? (
                      [
                        { id: "private", label: "Solo privati" },
                        { id: "public", label: "Solo pubblici" },
                      ]
                        .filter((o) => o.label.toLowerCase().includes(filterSearch.toLowerCase()))
                        .map((o) => (
                          <DropdownMenuCheckboxItem
                            key={o.id}
                            checked={visibilityFilter.has(o.id)}
                            onCheckedChange={() => toggleVisibility(o.id)}
                            onSelect={(e) => e.preventDefault()}
                            className="py-1.5 text-sm"
                          >
                            {o.label}
                          </DropdownMenuCheckboxItem>
                        ))
                    ) : filterCategory === "taskType" ? (
                      [
                        { id: NO_TASK_TYPE, label: "Senza tipo" },
                        ...TASK_TYPE_CHOICES.map((t) => ({ id: t.value, label: t.label })),
                      ]
                        .filter((o) => o.label.toLowerCase().includes(filterSearch.toLowerCase()))
                        .map((o) => {
                          const TIcon = TASK_TYPE_ICON[o.id] ?? CircleDashed;
                          return (
                            <DropdownMenuCheckboxItem
                              key={o.id}
                              checked={taskTypeFilter.has(o.id)}
                              onCheckedChange={() => toggleTaskType(o.id)}
                              onSelect={(e) => e.preventDefault()}
                              className="py-1.5 text-sm"
                            >
                              <TIcon
                                className={cn(
                                  "h-3.5 w-3.5",
                                  o.id === NO_TASK_TYPE
                                    ? "text-muted-foreground"
                                    : TONE_TEXT_CLASS[statusTone("taskType", o.id)],
                                )}
                              />
                              {o.label}
                            </DropdownMenuCheckboxItem>
                          );
                        })
                    ) : (
                      [
                        { id: UNASSIGNED, label: "Non assegnati" },
                        ...users.map((u) => ({ id: u.id, label: u.name })),
                      ]
                        .filter((o) => o.label.toLowerCase().includes(filterSearch.toLowerCase()))
                        .map((o) => (
                          <DropdownMenuCheckboxItem
                            key={o.id}
                            checked={assigneeFilter.has(o.id)}
                            onCheckedChange={() => toggleAssignee(o.id)}
                            onSelect={(e) => e.preventDefault()}
                            className="py-1.5 text-sm"
                          >
                            {o.label}
                          </DropdownMenuCheckboxItem>
                        ))
                    )}
                  </div>
                </div>
              </div>

              {/* Footer: azzera tutto / azzera solo la categoria attiva + conteggio */}
              <div className="flex items-center justify-between border-t px-3 py-2 text-xs">
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                  disabled={!activeFilters}
                  onClick={() => {
                    setClientFilter(new Set());
                    setProjectsFilter(new Set());
                    setAssigneeFilter(new Set());
                    setVisibilityFilter(new Set());
                    setTaskTypeFilter(new Set());
                  }}
                >
                  Cancella tutto
                </button>
                <div className="flex items-center gap-2 text-muted-foreground">
                  <button
                    type="button"
                    className="hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                    disabled={
                      filterCategory === "clients"
                        ? clientFilter.size === 0
                        : filterCategory === "projects"
                          ? projectsFilter.size === 0
                          : filterCategory === "visibility"
                          ? visibilityFilter.size === 0
                          : filterCategory === "taskType"
                            ? taskTypeFilter.size === 0
                            : assigneeFilter.size === 0
                    }
                    onClick={() => {
                      if (filterCategory === "clients") setClientFilter(new Set());
                      else if (filterCategory === "projects") setProjectsFilter(new Set());
                      else if (filterCategory === "visibility") setVisibilityFilter(new Set());
                      else if (filterCategory === "taskType") setTaskTypeFilter(new Set());
                      else setAssigneeFilter(new Set());
                    }}
                  >
                    Cancella
                  </button>
                  <span>
                    {filterCategory === "clients"
                      ? `${clientFilter.size} di ${clients.length}`
                      : filterCategory === "projects"
                        ? `${projectsFilter.size} di ${filterProjects.length}`
                        : filterCategory === "visibility"
                        ? `${visibilityFilter.size} di 2`
                        : filterCategory === "taskType"
                          ? `${taskTypeFilter.size} di ${TASK_TYPE_CHOICES.length + 1}`
                          : `${assigneeFilter.size} di ${users.length + 1}`}
                  </span>
                </div>
              </div>
            </DropdownMenuContent>
          </DropdownMenu>

          {projectFilter ? (
            <Badge
              variant="outline"
              className="order-7 h-9 gap-1.5 rounded-md px-3 text-sm font-normal lg:order-none"
            >
              <span className="max-w-40 truncate">{projectFilterName}</span>
              <button
                type="button"
                onClick={clearProjectFilter}
                aria-label="Rimuovi filtro progetto"
                className="rounded-sm text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </Badge>
          ) : null}

          {activeFilters ? (
            <Button
              variant="ghost"
              size="sm"
              className="order-8 lg:order-none"
              onClick={() => {
                setClientFilter(new Set());
                setProjectsFilter(new Set());
                setAssigneeFilter(new Set());
                setVisibilityFilter(new Set());
                setTaskTypeFilter(new Set());
                setSearch("");
              }}
            >
              Cancella filtri
            </Button>
          ) : null}
        </div>

        <div className="contents lg:flex lg:min-w-0 lg:flex-wrap lg:items-center lg:gap-2">
          {!personal ? (
            <Button
              variant={assigneeFilter.has(currentUserId) ? "default" : "outline"}
              size="sm"
              aria-label="Assegnati a me"
              className="order-5 lg:order-none"
              onClick={() => toggleAssignee(currentUserId)}
            >
              <span className="sm:hidden">A me</span>
              <span className="hidden sm:inline">Assegnati a me</span>
            </Button>
          ) : null}

          <Select value={sortMode} onValueChange={(v) => setSortMode(v as SortMode)}>
            <SelectTrigger className="order-6 h-9 w-auto lg:order-none" aria-label="Ordina per">
              {/* Sotto sm solo l'icona: il criterio scelto si vede aprendo il menu. */}
              <ArrowDownUp className="size-4 sm:hidden" aria-hidden />
              {/* SelectValue di Radix ignora className: lo nasconde il wrapper. */}
              <span className="line-clamp-1 max-sm:hidden">
                <SelectValue placeholder="Ordina" />
              </span>
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="manual">Ordine manuale</SelectItem>
              <SelectItem value="priority">Priorità</SelectItem>
              <SelectItem value="dueDate">Scadenza</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* `items-stretch` (default) invece di `items-start`: le colonne prendono
          tutta l'altezza della board, così l'area di rilascio di una colonna
          vuota è la colonna intera e non i pochi pixel del suo contenuto. */}
      {/* Sotto md lo scorrimento orizzontale si aggancia all'inizio di ogni
          colonna, così uno swipe porta alla colonna successiva invece di
          fermarsi a metà. Spento durante i drag: lo snap riporterebbe indietro
          lo scroll automatico verso il bordo. */}
      <div
        ref={columnsScrollRef}
        className={cn(
          "flex min-h-0 flex-1 gap-3 overflow-auto py-4",
          drag === null && draggingCol === null && "snap-x snap-mandatory md:snap-none",
        )}
      >
        {cols.map((col) => {
          const colTasks = visible
            .filter((t) => t.columnId === col.id)
            .sort((a, b) => compareTasks(a, b, sortMode));
          return (
            <Column
              key={col.id}
              column={col}
              count={colTasks.length}
              highlighted={overColumn === col.id && drag !== null}
              canManage={canManageColumns && !readOnly}
              dragging={draggingCol === col.id}
              dropTarget={overCol === col.id && draggingCol !== null && draggingCol !== col.id}
              onGripPointerDown={(e) => onColGripPointerDown(e, col.id)}
              onQuickAdd={(title) => quickAdd(col.id, title)}
              onRename={(name) => renameColumn(col.id, name)}
              onDelete={() => deleteColumn(col.id, col.name)}
              onToggleCompletion={() =>
                toggleColumnCompletion(col.id, !col.isCompletion)
              }
            >
              {colTasks.map((t) => (
                <Card
                  key={t.id}
                  task={t}
                  users={users}
                  dragging={drag?.taskId === t.id}
                  onPointerDown={onCardPointerDown}
                  onOpen={openTask}
                  onAssign={handleAssign}
                  onChangePriority={handleChangePriority}
                  onChangeType={handleChangeType}
                  onHover={prefetchDetail}
                />
              ))}
            </Column>
          );
        })}

        {canManageColumns && workspaceId ? (
          <NewColumnTile onCreate={createColumn} />
        ) : null}
      </div>

      {drag ? (
        <div
          ref={ghostRef}
          className="pointer-events-none fixed z-50 w-64 rounded-md border bg-card p-2.5 shadow-lg"
          style={{
            left: dragPosRef.current.x - 120,
            top: dragPosRef.current.y - 16,
            transform: "rotate(2deg)",
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <span className="min-w-0 break-words text-sm font-medium leading-snug">
              {drag.title}
            </span>
            <PriorityBadge priority={drag.priority} />
          </div>
        </div>
      ) : null}

      {modal ? (
        <TaskQuickEditDialog
          key={modal.task.id}
          task={modal.task}
          columns={cols}
          workspaces={workspaces}
          users={users}
          clients={clients}
          projects={projects}
          basePath={basePath}
          workspaceId={workspaceId}
          comments={modal.comments}
          subtasks={modal.subtasks}
          notes={modal.notes}
          attachments={modal.attachments}
          canManageAttachments={canManageAttachments}
          maxUploadBytes={maxUploadBytes}
          entries={modal.entries}
          currentUserId={currentUserId}
          canDeleteAnyComment={canDeleteAnyComment}
          canCreateProject={canCreateProject}
          onClose={closeTask}
          onDataChanged={() => reloadDetail(modal.task)}
        />
      ) : null}
    </div>
  );
}

const Column = memo(function Column({
  column,
  count,
  highlighted,
  canManage,
  dragging,
  dropTarget,
  onGripPointerDown,
  children,
  onQuickAdd,
  onRename,
  onDelete,
  onToggleCompletion,
}: {
  column: KanbanColumnData;
  count: number;
  highlighted: boolean;
  canManage: boolean;
  /** True se questa colonna è quella attualmente trascinata. */
  dragging: boolean;
  /** True se un'altra colonna trascinata è sopra questa (evidenzia il drop target). */
  dropTarget: boolean;
  onGripPointerDown: (e: React.PointerEvent) => void;
  children: React.ReactNode;
  onQuickAdd: (title: string) => void;
  onRename: (name: string) => void;
  onDelete: () => void;
  onToggleCompletion: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState(column.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (renaming) {
      setRenameDraft(column.name);
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renaming, column.name]);

  function commitRename() {
    const trimmed = renameDraft.trim();
    if (trimmed && trimmed !== column.name) onRename(trimmed);
    setRenaming(false);
  }

  return (
    <div
      data-column={column.id}
      className={cn(
        // Colonna flat (senza bordo): solo sfondo tenue. Gli stati di drag
        // colorano un bordo trasparente di base, così l'evidenziazione resta
        // visibile senza un bordo statico sempre presente.
        // Sotto sm la colonna è larga quasi quanto lo schermo e lascia
        // intravedere la successiva: con 18rem fissi le card restavano strette
        // e si vedeva un pezzo di colonna tagliato senza senso.
        "flex w-[calc(100vw-4rem)] shrink-0 snap-start flex-col rounded-lg border border-transparent bg-muted/30 transition-colors sm:w-72",
        highlighted && "border-primary bg-primary/5",
        dropTarget && "border-primary ring-2 ring-primary/40",
        dragging && "opacity-40",
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        {renaming ? (
          <Input
            ref={renameInputRef}
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitRename();
              } else if (e.key === "Escape") {
                setRenaming(false);
              }
            }}
            className="h-7 text-sm"
            aria-label="Rinomina colonna"
          />
        ) : (
          <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-muted-foreground">
            {canManage ? (
              <span
                onPointerDown={onGripPointerDown}
                // select-none: senza, il mousedown sul grip ancora una
                // selezione nativa che si estende su tutta la board durante
                // il drag (le card hanno la stessa protezione).
                className="shrink-0 touch-none select-none cursor-grab text-muted-foreground/50 hover:text-foreground active:cursor-grabbing"
                aria-label="Trascina per riordinare la colonna"
                title="Trascina per riordinare"
              >
                <GripVertical className="h-4 w-4" />
              </span>
            ) : null}
            {column.isCompletion ? (
              <Check
                className={cn("h-3.5 w-3.5 shrink-0", TONE_TEXT_CLASS.success)}
                aria-label="Colonna di completamento"
              />
            ) : null}
            <span className="truncate">{column.name}</span>
          </span>
        )}
        <div className="flex shrink-0 items-center gap-1">
          <span className="text-xs tabular-nums text-muted-foreground">
            {count}
          </span>
          {canManage && !renaming ? (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="text-muted-foreground hover:text-foreground"
                  aria-label="Gestisci colonna"
                >
                  <MoreVertical className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setRenaming(true)}>
                  Rinomina
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onToggleCompletion()}>
                  <Flag className="mr-2 h-4 w-4" />
                  {column.isCompletion
                    ? "Rimuovi completamento"
                    : "Segna come completamento"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => setConfirmDelete(true)}
                >
                  Elimina
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>

        <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Eliminare «{column.name}»?</AlertDialogTitle>
              <AlertDialogDescription>
                I task presenti in questa colonna verranno spostati in un&apos;altra
                colonna del workspace. L&apos;operazione non è reversibile.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Annulla</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={(event) => {
                  event.preventDefault();
                  onDelete();
                  setConfirmDelete(false);
                }}
              >
                Elimina
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      {/* `flex-1 min-h-0` sul corpo: la colonna resta alta quanto la board e
          non si allunga oltre — sono le card a scorrere internamente
          (overflow-y-auto sotto), così lo sfondo copre sempre tutta la
          colonna invece di interrompersi dove finisce l'altezza "stretch". */}
      <div className="flex min-h-0 flex-1 flex-col px-3 pt-3 pb-3">
        <div
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto"
          // Lo spazio vuoto sotto le card resta comunque area di rilascio
          // valida (il drop risolve con elementFromPoint → [data-column]).
        >
          {count === 0 ? (
            <p className="px-1 py-2 text-xs text-muted-foreground/70">Nessun task</p>
          ) : null}
          {children}
        </div>
        <form
          className="flex items-end gap-1 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            onQuickAdd(draft);
            setDraft("");
          }}
        >
          {/* Textarea invece di input: un titolo lungo va a capo e il campo
              si allunga (field-sizing-content) fino a max-h, poi scorre.
              Il titolo resta su una riga sola: Invio crea il task e gli a
              capo incollati diventano spazi. */}
          <ReadOnlyFieldset className="flex w-full items-end gap-1">
          <Textarea
            value={draft}
            onChange={(e) =>
              setDraft(e.target.value.replace(/\s*\n+\s*/g, " "))
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            rows={1}
            placeholder="Nuovo task…"
            className="max-h-40 min-h-8 resize-none px-3 py-[5px] text-sm md:text-sm"
            aria-label={`Nuovo task in ${column.name}`}
          />
          <Button type="submit" size="icon" variant="ghost" className="h-8 w-8 shrink-0">
            <Plus className="h-4 w-4" />
          </Button>
          </ReadOnlyFieldset>
        </form>
      </div>
    </div>
  );
});

function NewColumnTile({ onCreate }: { onCreate: (name: string) => void }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (adding) inputRef.current?.focus();
  }, [adding]);

  if (!adding) {
    return (
      <button
        type="button"
        onClick={() => setAdding(true)}
        className="flex h-8 w-72 shrink-0 snap-start items-center gap-2 rounded-md border border-dashed px-3 text-sm text-muted-foreground hover:border-foreground/30 hover:text-foreground"
      >
        <Plus className="h-4 w-4 shrink-0" />
        Aggiungi colonna
      </button>
    );
  }

  return (
    <form
      className="flex h-8 w-72 shrink-0 snap-start items-center gap-1 rounded-md border px-2"
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = draft.trim();
        if (trimmed) onCreate(trimmed);
        setDraft("");
        setAdding(false);
      }}
    >
      <Input
        ref={inputRef}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setDraft("");
            setAdding(false);
          }
        }}
        placeholder="Nome colonna…"
        className="h-7 text-sm"
        aria-label="Nome nuova colonna"
      />
      <Button type="submit" size="icon" variant="ghost" className="h-7 w-7 shrink-0">
        <Plus className="h-4 w-4" />
      </Button>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="h-7 w-7 shrink-0"
        onClick={() => {
          setDraft("");
          setAdding(false);
        }}
      >
        <X className="h-4 w-4" />
      </Button>
    </form>
  );
}

/**
 * Priorità come glifo colorato invece che come parola.
 *
 * Sulla card la pastiglia "Urgente" si mangiava un terzo della prima riga e
 * spingeva il titolo a capo; il simbolo dice la stessa cosa nello spazio di
 * un'icona. Sono gli stessi simboli e colori della lista task, del dettaglio e
 * del modal (PRIORITY_ICON/TONE_TEXT_CLASS), così la freccia doppia significa
 * "urgente" ovunque. Il testo resta accessibile: `title` per il puntatore,
 * `aria-label` per gli screen reader.
 */
function PriorityBadge({ priority }: { priority: string }) {
  const Icon = PRIORITY_ICON[priority] ?? Equal;
  const label = statusLabel("priority", priority);
  return (
    <span
      title={`Priorità: ${label}`}
      aria-label={`Priorità: ${label}`}
      className={cn(
        "mt-0.5 flex size-4 shrink-0 items-center justify-center",
        TONE_TEXT_CLASS[statusTone("priority", priority)],
      )}
    >
      <Icon className="size-4" aria-hidden />
    </span>
  );
}

const Card = memo(function Card({
  task,
  users,
  dragging,
  onPointerDown,
  onOpen,
  onAssign,
  onChangePriority,
  onChangeType,
  onHover,
}: {
  task: KanbanTask;
  users: NamedRef[];
  dragging: boolean;
  onPointerDown: (e: React.PointerEvent, task: KanbanTask) => void;
  onOpen: (task: KanbanTask) => void;
  onAssign: (taskId: string, userId: string) => void;
  onChangePriority: (taskId: string, priority: string) => void;
  onChangeType: (taskId: string, type: string | null) => void;
  /** Precarica il payload del modal all'hover, così il click apre all'istante. */
  onHover: (taskId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { readOnly, reason } = useReadOnly();

  return (
    <div
      data-task-id={task.id}
      role="button"
      tabIndex={0}
      aria-label={`Task: ${task.title}${task.isPrivate ? " (privato)" : ""}`}
      onPointerEnter={() => onHover(task.id)}
      onPointerDown={(e) => onPointerDown(e, task)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(task);
        }
      }}
      className={cn(
        // cursor-pointer: la card si apre col click; la "manina che afferra"
        // arriva solo a drag iniziato, via body[data-board-dragging] (globals.css).
        // relative + overflow-hidden: ancorano la StalenessBar "edge" al bordo
        // inferiore e la ritagliano sugli angoli arrotondati.
        // shrink-0: l'overflow-hidden azzera la min-height automatica del flex
        // item, e nella colonna piena le card si schiaccerebbero invece di far
        // scattare lo scroll del contenitore.
        "relative shrink-0 touch-pan-y select-none cursor-pointer space-y-2 overflow-hidden rounded-md border bg-card p-2.5 transition-colors hover:border-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
        dragging && "opacity-40",
      )}
    >
      {/* Titolo: la prima riga è tutta sua — l'identità del task (tipo, codice,
          priorità) sta nel piede, stile Jira. */}
      <div className="flex items-start gap-1 text-sm font-medium leading-snug">
        {task.isPrivate ? (
          <Lock
            className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground"
            aria-label="Privato"
          />
        ) : null}
        <span className="min-w-0 break-words">{task.title}</span>
      </div>

      {/* Contesto cliente/progetto: solo se c'è — niente riga segnaposto. */}
      {task.clientName || task.projectName ? (
        <div className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          {task.clientName ? (
            <span className="min-w-0 truncate" title={task.clientName}>
              {task.clientName}
            </span>
          ) : null}
          {task.clientName && task.projectName ? (
            <span className="shrink-0 text-muted-foreground/50">/</span>
          ) : null}
          {task.projectName ? (
            <span className="min-w-0 truncate" title={task.projectName}>
              {task.projectName}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Piede alla Jira: identità a sinistra (tipo · codice · priorità),
          scadenza/subtask/avatar a destra. Solo i picker fermano la
          propagazione: un click sul codice apre comunque il task. */}
      <div className="flex items-center gap-2">
        <span className="-ml-1 flex min-w-0 items-center gap-0.5">
          <span
            className="flex shrink-0 items-center"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <ReadOnlyFieldset className="contents">
              <TypePicker
                value={task.type}
                onSelect={(t) => onChangeType(task.id, t)}
              />
            </ReadOnlyFieldset>
          </span>
          {task.code ? (
            <span className="min-w-0 truncate font-mono text-xs font-medium text-muted-foreground">
              {task.code}
            </span>
          ) : null}
          <span
            className="flex shrink-0 items-center"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <ReadOnlyFieldset className="contents">
              <PriorityPicker
                value={task.priority}
                onSelect={(p) => onChangePriority(task.id, p)}
              />
            </ReadOnlyFieldset>
          </span>
        </span>

        <span className="ml-auto flex shrink-0 items-center gap-2">
          {task.dueDate ? (
            isTaskOverdue(task) ? (
              <Badge className={cn("border-transparent px-1.5 py-0 text-xs", TONE_CLASS.danger)}>
                {formatRome(new Date(task.dueDate), { day: "2-digit", month: "short" })}
              </Badge>
            ) : (
              <span className="text-xs text-muted-foreground">
                {formatRome(new Date(task.dueDate), { day: "2-digit", month: "short" })}
              </span>
            )
          ) : null}

          {task.subtasksTotal > 0 ? (
            <span
              className={cn(
                "flex shrink-0 items-center gap-0.5 text-xs",
                task.subtasksDone === task.subtasksTotal
                  ? TONE_FG_CLASS.success
                  : "text-muted-foreground",
              )}
              title={`${task.subtasksDone} di ${task.subtasksTotal} subtask completati`}
            >
              <ListChecks className="h-3 w-3" />
              {task.subtasksDone}/{task.subtasksTotal}
            </span>
          ) : null}

          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                disabled={readOnly}
                title={readOnly ? reason : (task.assigneeName ?? "Assegna")}
                aria-label={task.assigneeName ? `Assegnato a ${task.assigneeName}` : "Assegna task"}
                // Colore per persona (dal suo id): la stessa faccia ha lo
                // stesso colore su card, elenco task e avatar di presenza.
                style={userAvatarStyle(task.assignedToId)}
                className={cn(
                  "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors",
                  task.assignedToId
                    ? "hover:ring-2 hover:ring-primary/30"
                    : "bg-muted text-muted-foreground hover:bg-primary/10 hover:text-primary",
                )}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => { e.stopPropagation(); setOpen(true); }}
              >
                {task.assigneeName ? initials(task.assigneeName) : "—"}
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-48 p-1" align="end">
              <div className="flex flex-col gap-0.5">
                <button
                  type="button"
                  className="flex items-center gap-2 rounded px-2 py-1.5 text-sm text-muted-foreground hover:bg-muted"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => { e.stopPropagation(); onAssign(task.id, ""); setOpen(false); }}
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-xs">—</span>
                  Nessuno
                </button>
                {users.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    className={cn(
                      "flex items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted",
                      task.assignedToId === u.id && "bg-primary/10 font-medium",
                    )}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); onAssign(task.id, u.id); setOpen(false); }}
                  >
                    <span
                      style={userAvatarStyle(u.id)}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
                    >
                      {initials(u.name)}
                    </span>
                    <span className="truncate">{u.name}</span>
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        </span>
      </div>

      <StalenessBar
        statusChangedAt={task.statusChangedAt}
        priority={task.priority}
        variant="edge"
      />
    </div>
  );
});
