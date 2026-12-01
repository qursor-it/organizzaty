import { z } from "zod";
import { TaskPriority, TaskStatus, TaskType } from "@/generated/prisma/client";
import {
  clearableDateSchema,
  clearableEnum,
  clearableString,
  externalIdSchema,
  optionalDateSchema,
  optionalString,
  paginationSchema,
} from "@/lib/validation";

// Semantica ""→undefined (non toccare) vs ""→null (azzera): vedi i doc dei
// rispettivi helper in src/lib/validation.ts. I nullable servono ai campi
// azzerabili da UI (select "Nessuno", input date svuotato).
const optStr = optionalString(5000);
const optStrNullable = clearableString(5000);
const optNum = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.number().min(0, "Le ore non possono essere negative").optional(),
);
const optDate = optionalDateSchema;
const optDateNullable = clearableDateSchema;

export const createTaskSchema = z.object({
  title: z.string().trim().min(1, "Titolo richiesto").max(300),
  description: optStr,
  clientId: optStrNullable,
  projectId: optStrNullable,
  assignedToId: optStrNullable,
  status: z.nativeEnum(TaskStatus).default(TaskStatus.todo),
  priority: z.nativeEnum(TaskPriority).default(TaskPriority.medium),
  // Classificazione stile Jira. Nullable (il tipo si può togliere a mano): il
  // default `task` lo applica createTask, non lo schema — updateTaskSchema
  // eredita da qui e un default riscriverebbe il tipo a ogni update.
  type: clearableEnum(TaskType),
  startDate: optDateNullable,
  dueDate: optDateNullable,
  estimatedHours: optNum,
  actualHours: optNum,
  // Campo UI-only: indica se il task è/deve essere privato. Tradotto in ownerId nel service.
  // undefined (campo assente) = "non modificare"; presente = valore booleano.
  isPrivate: z.preprocess(
    (v) => (v === undefined ? undefined : v === "on" || v === "true" || v === true),
    z.boolean().optional(),
  ),
  workspaceId: optStrNullable,
  // Colonna kanban di destinazione (board quick-add). Se assente, il service la
  // deriva dallo status nel workspace indicato.
  columnId: optStrNullable,
  // Posizione nel giorno della vista mobile planner (creazione dal composer:
  // in coda al giorno). Assente = 0.
  plannerOrder: z.coerce.number().int().min(0).optional(),
  // ID esterno per import idempotenti (connettore Claude/API). Solo in
  // creazione: l'update lo esclude (omit) per impedire di ri-puntare
  // l'ancora di idempotenza di un altro record via PATCH.
  externalId: externalIdSchema.optional(),
});

export const updateTaskSchema = createTaskSchema
  .omit({ externalId: true })
  .partial()
  .extend({
  // Token di concorrenza ottimistica: se valorizzato, l'update fallisce con
  // ConflictError se il task è stato modificato nel frattempo da altri.
  // ponytail: solo il form di edit completo lo passa — il quick-edit kanban
  // e le mutazioni singolo-campo (drag&drop, assegnazione) restano
  // last-write-wins, rischio basso su un singolo campo.
  expectedUpdatedAt: optDate,
});

export const listTasksQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(TaskStatus).optional(),
  priority: z.nativeEnum(TaskPriority).optional(),
  assignedToId: optStr,
  projectId: optStr,
  clientId: optStr,
  search: optStr,
  /** Solo i task ancora aperti (esclude done/cancelled): per i totali "veri" dei pannelli. */
  openOnly: z.coerce.boolean().optional(),
  /** Colonna ordinabile dalla lista task (solo "title" per ora). */
  sort: z.enum(["title"]).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
});

/**
 * Task di un progetto per la card Task della pagina progetto: `open` sono tutti
 * gli aperti in un colpo solo (la card li raggruppa per stato), `closed` i
 * conclusi a blocchi, dal più recente («Mostra altri»).
 */
export const listProjectTasksQuerySchema = z.object({
  scope: z.enum(["open", "closed"]),
  page: z.coerce.number().int().min(1).default(1),
});

/** Riordino/spostamento drag di task in una colonna kanban (ids nell'ordine finale). */
export const reorderTasksSchema = z.object({
  columnId: z.string().min(1),
  orderedIds: z.array(z.string().min(1)).max(500),
});

export const addTimeEntrySchema = z.object({
  taskId: z.string().min(1),
  minutes: z.coerce.number().int().min(1, "Tempo richiesto").max(24 * 60),
  note: optStr,
  workedAt: optDate,
});

/** Ripristino di un task eliminato (undo), con lo status precedente alla cancellazione. */
export const restoreTaskSchema = z.object({
  id: z.string().min(1),
  status: z.nativeEnum(TaskStatus),
});

// --- Subtask ---

export const createSubtaskSchema = z.object({
  taskId: z.string().min(1),
  title: z.string().trim().min(1, "Titolo richiesto").max(300),
});

export const updateSubtaskSchema = z.object({
  title: z.string().trim().min(1, "Titolo richiesto").max(300).optional(),
  done: z.boolean().optional(),
});

/** Riordino drag & drop dei subtask (ids nell'ordine finale). */
export const reorderSubtasksSchema = z.object({
  taskId: z.string().min(1),
  orderedIds: z.array(z.string().min(1)).min(1).max(200),
});

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Query della vista mobile planner: `week` è una chiave-giorno qualsiasi della
 * settimana voluta (il service la normalizza al lunedì). Invalida o assente ⇒
 * settimana corrente, come il parseAnchor del calendario.
 */
export const plannerQuerySchema = z.object({
  week: z.preprocess(
    (v) => (typeof v === "string" && DAY_KEY_RE.test(v) ? v : undefined),
    z.string().optional(),
  ),
});

/**
 * Query della pagina dettaglio task: `from=planner` (con la `week` del planner)
 * fa tornare "Indietro" alla settimana del planner mobile da cui si è aperto
 * il task. Ogni altro valore è ignorato: si torna all'elenco dei task.
 */
export const taskDetailQuerySchema = plannerQuerySchema.extend({
  from: z.preprocess(
    (v) => (v === "planner" ? v : undefined),
    z.literal("planner").optional(),
  ),
});

/** Creazione rapida dal planner: dueDay = chiave-giorno Rome; null/assente = "Senza data". */
export const createPlannerTaskSchema = z.object({
  title: z.string().trim().min(1, "Titolo richiesto").max(300),
  dueDay: z.string().regex(DAY_KEY_RE).nullable().optional(),
  isPrivate: z.boolean().default(true),
});

/**
 * Drop del drag planner: `orderedIds` è l'ordine finale della sezione di
 * destinazione (incluso il task spostato); `dueDay` è il giorno di destinazione
 * (null = "Senza data"). Copre sia il riordino nel giorno sia il cambio giorno.
 */
export const movePlannerTaskSchema = z
  .object({
    taskId: z.string().min(1),
    dueDay: z.string().regex(DAY_KEY_RE).nullable(),
    orderedIds: z.array(z.string().min(1)).min(1).max(500),
  })
  .refine((v) => v.orderedIds.includes(v.taskId), {
    message: "Il task spostato deve far parte dell'ordine di destinazione",
  });
