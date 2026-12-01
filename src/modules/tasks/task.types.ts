import type { z } from "zod";
import type { TaskPriority, TaskStatus, TaskType } from "@/generated/prisma/client";
import type {
  addTimeEntrySchema,
  createPlannerTaskSchema,
  createSubtaskSchema,
  createTaskSchema,
  listProjectTasksQuerySchema,
  listTasksQuerySchema,
  movePlannerTaskSchema,
  reorderSubtasksSchema,
  updateSubtaskSchema,
  updateTaskSchema,
} from "./task.schema";

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>;
export type ListProjectTasksQuery = z.infer<typeof listProjectTasksQuerySchema>;
export type AddTimeEntryInput = z.infer<typeof addTimeEntrySchema>;
export type CreatePlannerTaskInput = z.infer<typeof createPlannerTaskSchema>;
export type MovePlannerTaskInput = z.infer<typeof movePlannerTaskSchema>;
export type CreateSubtaskInput = z.infer<typeof createSubtaskSchema>;
export type UpdateSubtaskInput = z.infer<typeof updateSubtaskSchema>;
export type ReorderSubtasksInput = z.infer<typeof reorderSubtasksSchema>;

/** Sotto-attività di un task (checklist fatto/non fatto). */
export interface SubtaskData {
  id: string;
  taskId: string;
  title: string;
  done: boolean;
  sortOrder: number;
  createdAt: Date;
}



export interface TaskTimeEntryData {
  id: string;
  taskId: string;
  userId: string | null;
  userName: string | null;
  minutes: number;
  note: string | null;
  workedAt: Date;
}

export interface TaskData {
  id: string;
  clientId: string | null;
  projectId: string | null;
  assignedToId: string | null;
  /** Se valorizzato, il task è privato e appartiene a questo utente. Null = pubblico. */
  ownerId: string | null;
  workspaceId: string | null;
  columnId: string | null;
  code: string;
  /** ID esterno per import idempotenti (null = creato da UI). */
  externalId: string | null;
  title: string;
  description: string | null;
  status: TaskStatus;
  sortOrder: number;
  plannerOrder: number;
  priority: TaskPriority;
  type: TaskType | null;
  startDate: Date | null;
  dueDate: Date | null;
  estimatedHours: number | null;
  actualHours: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  archivedAt: Date | null;
}

export interface TaskListItem {
  id: string;
  code: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  type: TaskType | null;
  clientId: string | null;
  projectId: string | null;
  assignedToId: string | null;
  ownerId: string | null;
  dueDate: Date | null;
  actualHours: number;
}

export interface PaginatedTasks {
  items: TaskListItem[];
  total: number;
  page: number;
  pageSize: number;
}

/** Riga della card Task nella pagina progetto (cliente e progetto impliciti). */
export interface ProjectTaskItem {
  id: string;
  code: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  type: TaskType | null;
  assignedToId: string | null;
  isPrivate: boolean;
  dueDate: Date | null;
  actualHours: number;
  /** Ultimo cambio di stato: ordina i conclusi dal più recente. */
  statusChangedAt: Date;
  subtasksDone: number;
  subtasksTotal: number;
}

export interface PaginatedProjectTasks {
  items: ProjectTaskItem[];
  total: number;
  page: number;
  pageSize: number;
}

/** Conteggi grezzi dei task di un progetto, come escono dal repository. */
export interface ProjectTaskCounts {
  byStatus: Partial<Record<TaskStatus, number>>;
  /** Task aperti con scadenza prima di oggi (fuso Roma). */
  overdue: number;
  /** Task pubblici del progetto per workspace (solo quelli su una board). */
  byWorkspace: { workspaceId: string; count: number }[];
}

/** Numeri dei task di un progetto per KPI e gruppi della pagina progetto. */
export interface ProjectTaskStats {
  byStatus: Partial<Record<TaskStatus, number>>;
  overdue: number;
  /**
   * Board di team dove finiscono i task creati dalla pagina progetto e dove
   * porta «Apri in kanban»: quella con più task del progetto, altrimenti la
   * prima board di team. Null se non esiste nessuna board di team.
   */
  mainWorkspaceId: string | null;
}

/** Task arricchito coi nomi, per la board kanban. */
export interface BoardTask {
  id: string;
  code: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  type: TaskType | null;
  clientId: string | null;
  clientName: string | null;
  projectId: string | null;
  projectName: string | null;
  assignedToId: string | null;
  assigneeName: string | null;
  dueDate: Date | null;
  /** Ultimo cambio di colonna: alimenta l'indicatore di anzianità sulla card. */
  statusChangedAt: Date;
  /** True se il task è privato (ownerId valorizzato). */
  isPrivate: boolean;
  workspaceId: string | null;
  /** Colonna kanban in cui si trova (per-workspace). */
  columnId: string | null;
  /** Ordinamento manuale nella colonna. */
  sortOrder: number;
  /** Ordinamento manuale dentro il giorno nella vista mobile planner. */
  plannerOrder: number;
  /** Subtask completati / totali (badge "n/m" sulla card; 0/0 = nessun subtask). */
  subtasksDone: number;
  subtasksTotal: number;
}

/** Dati della vista mobile planner: settimana mostrata + task dell'utente. */
export interface PlannerWeek {
  /** Lunedì della settimana mostrata (chiave "YYYY-MM-DD", fuso Rome). */
  weekStart: string;
  /** Task della settimana + quelli senza scadenza, già filtrati per l'utente. */
  tasks: BoardTask[];
}

/** Task arricchito coi nomi, per la vista archivio (stessa forma di BoardTask + data archiviazione). */
export interface ArchivedTask extends BoardTask {
  archivedAt: Date;
}

export interface PaginatedArchivedTasks {
  items: ArchivedTask[];
  total: number;
  page: number;
  pageSize: number;
}
