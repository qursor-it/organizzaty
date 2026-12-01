import { markdownToHtml, unsupportedMarkdownFeatures } from "@/lib/collab/markdown";
import { publishBoardChange } from "@/lib/collab/publish";
import { buildDocName } from "@/lib/collab/registry";
import { ConflictError, messageFromError, NotFoundError } from "@/lib/errors";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { rateLimit, type RateLimitResult } from "@/lib/rate-limit";
import { auditActor, writeAuditLog } from "@/modules/audit/audit.service";
import { createComment, listComments } from "@/modules/comments/comment.service";
import * as noteRepo from "@/modules/notes/note.repository";
import {
  createNote,
  getNoteByExternalId,
  setNoteVisibility,
  updateNote,
} from "@/modules/notes/note.service";
import type { NoteData } from "@/modules/notes/note.types";
import { canEditNote } from "@/modules/notes/note.permissions";
import { canAccessTask, canAssignToOthers } from "@/modules/tasks/task.permissions";
import * as taskRepo from "@/modules/tasks/task.repository";
import {
  createSubtask,
  createTask,
  getTaskByExternalId,
  listSubtasks,
  listTasksByExternalIdPrefix,
  updateTask,
} from "@/modules/tasks/task.service";
import type { TaskData } from "@/modules/tasks/task.types";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import type { IncomingTaskState } from "./doc-import.merge";
import { decideNoteAction, decideTaskAction } from "./doc-import.merge";
import { canImportDocuments } from "./doc-import.permissions";
import {
  resolveAssigneeRef,
  resolveClientRef,
  resolveColumnRef,
  resolveFolderRef,
  resolveProjectRef,
  resolveWorkspaceRef,
} from "./doc-import.refs";
import { collabDocsExist } from "./doc-import.repository";
import {
  buildNoteExternalId,
  buildSourcePrefix,
  buildTaskExternalId,
  importDocumentSchema,
} from "./doc-import.schema";
import {
  toOutcome,
  type ImportDocumentInput,
  type ImportNoteInput,
  type ImportOutcome,
  type ImportPlan,
  type ImportSourceInfo,
  type ImportTaskInput,
  type NotePlanEntry,
  type PlanReason,
  type OrphanTask,
  type TaskPlanEntry,
  type UnresolvedRefPolicy,
} from "./doc-import.types";

/**
 * Service del doc-import: **orchestra, non implementa**.
 *
 * La policy di merge vive tutta in doc-import.merge.ts (funzioni pure), i
 * riferimenti si risolvono in doc-import.refs.ts, il contratto in
 * doc-import.schema.ts. Qui c'è solo la sequenza: risolvi → leggi → decidi →
 * (eventualmente) scrivi passando dai service degli altri moduli.
 *
 * `planImport` e `applyImport` sono lo stesso codice, non due percorsi: il
 * piano contiene i payload già pronti per `createTask`/`updateTask`/
 * `createNote`, e `apply` si limita a eseguirli. Se fossero due strade
 * diverse, `mode: "plan"` mentirebbe al primo refactor
 * (docs/epic/connettore-claude-mcp.md, § 1.4).
 *
 * Repository usati direttamente, e perché:
 *  - `taskRepo.findByCode` — il service espone solo `getTask`, che lancia
 *    NotFound: per un import "codice non trovato" è un esito normale (si
 *    ricade sull'externalId), non un errore. Il controllo di accesso che
 *    `getTask` farebbe è replicato con `canAccessTask`.
 *  - `taskRepo.setExternalId` / `noteRepo.setExternalId` — riancorare è
 *    un'operazione del solo import: `updateTaskSchema` esclude apposta
 *    `externalId` (un PATCH non deve poter ri-puntare l'ancora di un altro
 *    record) e `updateNoteSchema` non lo espone affatto.
 *  - `collabDocsExist` — repository di questo modulo (vedi il suo doc).
 * Tutto il resto passa dai service: permessi, notifiche, timeline e codice del
 * task restano quelli di sempre, anche quando a scrivere è un modello.
 */

/** Documento vuoto nello schema collaborativo (quel che produce l'editor senza testo). */
const EMPTY_HTML = "<p></p>";

/**
 * Tetto di import per attore. Un import è un'operazione manuale e costosa
 * (fino a 50 task in sequenza): il limite protegge dal loop accidentale di un
 * client automatico, non è una difesa di sicurezza — quella è la revoca del
 * token (docs/SECURITY.md, rischio 5 dell'epic).
 */
const IMPORT_RATE_LIMIT_RUNS = 10;
const IMPORT_RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;

/**
 * Bucket dell'import, condiviso da TUTTI i suoi ingressi: la route REST
 * /api/v1/import/documents e il tool MCP `importa_documento`. La chiave è
 * l'attore, non la rotta — via MCP la route non viene mai toccata, e un
 * contatore per-transport si aggirerebbe semplicemente cambiando ingresso.
 *
 * Vive qui e non nei chiamanti perché la politica appartiene all'operazione;
 * la traduzione in risposta invece è di chi chiama (429 con Retry-After
 * sull'API, ConflictError didattico sul tool).
 */
export async function consumeImportRateLimit(actorId: string): Promise<RateLimitResult> {
  return await rateLimit(`doc-import:${actorId}`, IMPORT_RATE_LIMIT_RUNS, IMPORT_RATE_LIMIT_WINDOW_MS);
}

/**
 * Tetto di `createTaskSchema.description` (optionalString(5000)). Il markdown
 * del contratto arriva a 20000 caratteri e in HTML cresce ancora: superarlo
 * fa fallire la scrittura, quindi il piano lo dice PRIMA invece di far
 * scoprire il limite a metà di un apply.
 */
const TASK_DESCRIPTION_MAX = 5000;

// --- Risoluzione dei riferimenti ---------------------------------------------

type RefKind = "client" | "project" | "assignee" | "column" | "folder";

type RefResult = { ok: true; id: string } | { ok: false; message: string };

type RefResolver = (kind: RefKind, ref: string) => Promise<RefResult>;

/**
 * Risolutore con cache per valore distinto: un documento che ripete lo stesso
 * `clientRef` su venti task non deve rileggere venti volte la lista clienti.
 *
 * `onUnresolvedRef` decide cosa succede a un ref che non si risolve:
 *  - `fail`   — l'errore del resolver risale così com'è (ValidationError con i
 *               candidati) e nessuna scrittura parte: è un errore di
 *               preparazione, non di esecuzione (rischio 2 dell'epic);
 *  - `skip`   — la voce che porta quel ref diventa `skipped`;
 *  - `ignore` — la voce procede senza quel collegamento, con un warning.
 */
function createRefResolver(
  actor: AuthUser,
  workspaceId: string,
  policy: UnresolvedRefPolicy,
): RefResolver {
  const cache = new Map<string, RefResult>();

  async function lookup(kind: RefKind, ref: string): Promise<string> {
    switch (kind) {
      case "client":
        return (await resolveClientRef(actor, ref)).id;
      case "project":
        return (await resolveProjectRef(actor, ref)).id;
      case "assignee":
        return (await resolveAssigneeRef(actor, ref)).id;
      case "column":
        return (await resolveColumnRef(workspaceId, ref)).id;
      case "folder":
        return (await resolveFolderRef(actor, ref)).id;
    }
  }

  return async function resolve(kind, ref) {
    const cacheKey = `${kind}|${ref}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;
    let result: RefResult;
    try {
      result = { ok: true, id: await lookup(kind, ref) };
    } catch (error) {
      if (policy === "fail") throw error;
      result = { ok: false, message: messageFromError(error) };
    }
    cache.set(cacheKey, result);
    return result;
  };
}

/** Collegamenti risolti di una voce: `undefined` = assente, `null` = azzera. */
interface ResolvedLinks {
  clientId?: string | null;
  projectId?: string | null;
  assignedToId?: string | null;
  columnId?: string | null;
  folderId?: string | null;
  /** Messaggi dei ref non risolti (solo con policy `skip`/`ignore`). */
  errors: string[];
}

type LinkField = "clientId" | "projectId" | "assignedToId" | "columnId" | "folderId";

async function resolveLinks(
  resolve: RefResolver,
  spec: [RefKind, LinkField, string | null | undefined][],
): Promise<ResolvedLinks> {
  const links: ResolvedLinks = { errors: [] };
  for (const [kind, field, ref] of spec) {
    if (ref === undefined) continue;
    if (ref === null) {
      links[field] = null;
      continue;
    }
    const result = await resolve(kind, ref);
    if (result.ok) links[field] = result.id;
    else links.errors.push(result.message);
  }
  return links;
}

// --- Conversione del contenuto -----------------------------------------------

interface ConvertedMarkdown {
  /** `undefined` = campo assente nel documento (non toccare). */
  html?: string;
  warnings: string[];
}

/**
 * Markdown → HTML canonico, una volta sola per campo. Il confronto
 * "unchanged" avviene sull'HTML: convertire dopo il diff farebbe vedere una
 * differenza fittizia a ogni run.
 *
 * `null` esplicito (azzera) diventa il paragrafo vuoto: `createTaskSchema.
 * description` è `optionalString`, non accetta null — e "<p></p>" è
 * esattamente ciò che l'editor collaborativo salva per un corpo svuotato.
 */
function convertMarkdown(markdown: string | null | undefined): ConvertedMarkdown {
  if (markdown === undefined) return { warnings: [] };
  if (markdown === null) return { html: EMPTY_HTML, warnings: [] };
  return { html: markdownToHtml(markdown), warnings: unsupportedMarkdownFeatures(markdown) };
}

/** "YYYY-MM-DD" → mezzanotte UTC, la stessa coercizione di `z.coerce.date()`. */
function dateFromDayKey(day: string | null | undefined): Date | null | undefined {
  if (day === undefined) return undefined;
  if (day === null) return null;
  return new Date(day);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// --- Piano: task --------------------------------------------------------------

/** Fotografia di un task del documento prima della decisione di merge. */
interface TaskDraft {
  input: ImportTaskInput;
  externalId: string;
  existing: TaskData | null;
  links: ResolvedLinks;
  descriptionHtml?: string;
  /** Ore stimate normalizzate (vedi normalizeEstimatedHours). */
  estimatedHours?: number;
  warnings: string[];
  /** Valorizzato solo con policy `skip` e un ref non risolto: la voce si salta. */
  unresolved: string | null;
  /** Valorizzato quando la voce non è utilizzabile (vedi TaskLookup). */
  blocked: Blocked | null;
}

/**
 * `createTaskSchema.estimatedHours` è `optNum`: ""/null/undefined diventano
 * tutti `undefined`, quindi il campo non è azzerabile dal contratto dei task.
 * Se lasciassimo passare il `null` del documento, il merge vedrebbe una
 * divergenza a ogni run e produrrebbe un `update` che non scrive niente —
 * idempotenza rotta. Meglio non toccarlo e dirlo.
 */
function normalizeEstimatedHours(
  input: ImportTaskInput,
  warnings: string[],
): number | undefined {
  if (input.estimatedHours === null) {
    warnings.push(
      "azzeramento di estimatedHours non supportato dal contratto dei task: valore lasciato invariato",
    );
    return undefined;
  }
  return input.estimatedHours ?? undefined;
}

/** Motivo per cui una voce non è utilizzabile, già nella forma dell'esito. */
interface Blocked {
  reason: PlanReason;
  message: string;
}

/** Esito del lookup: il record trovato, oppure il motivo per cui è inservibile. */
interface TaskLookup {
  task: TaskData | null;
  /**
   * Non è `null` (che significherebbe "si crea"): l'externalId è unique
   * globale, quindi lasciar proseguire farebbe esplodere la scrittura con un
   * P2002 poco leggibile — e in `plan` non si vedrebbe affatto.
   */
  blocked: Blocked | null;
}

/**
 * Lookup a due livelli (§ "Identità — due livelli, il codice vince"):
 * `existingCode` per primo perché è l'identità che assegna HUB e che nessuna
 * riscrittura del documento può inventare diversa; poi l'externalId derivato,
 * e infine quello del `previousRef` se il documento è stato rinominato.
 *
 * Un task trovato per codice ma non accessibile (privato di qualcun altro) si
 * tratta come non trovato: stessa dottrina 404-non-403 del resto dell'app, e
 * un documento non deve poter dedurre l'esistenza di un task che non vede.
 *
 * Sull'ANCORA, invece, un record non visibile non può essere ignorato:
 * `getTaskByExternalId` lancia NotFound (assertCanAccessTask) e senza questa
 * cattura l'eccezione risalirebbe fino a far fallire l'intero import — anche
 * in `mode: "plan"`, che non scrive niente. Diventa una voce `skipped`, e le
 * altre proseguono (continue-on-error, rischio 2 dell'epic).
 */
async function lookupExistingTask(
  actor: AuthUser,
  source: ImportDocumentInput["source"],
  task: ImportTaskInput,
  externalId: string,
): Promise<TaskLookup> {
  if (task.existingCode) {
    const byCode = await taskRepo.findByCode(task.existingCode);
    if (byCode && canAccessTask(actor, byCode)) {
      // Il codice ha vinto, ma l'ancora che gli daremmo potrebbe essere già di
      // un ALTRO task (tipico: il run precedente aveva ancorato questa key a
      // un task diverso). `setExternalId` esploderebbe con un P2002 all'apply,
      // dopo che il piano ha mostrato un `adopt` pulito. Si legge dal
      // repository e non dal service: il vincolo unique vede anche i record
      // cancellati e quelli che l'attore non può leggere.
      if (byCode.externalId !== externalId) {
        const holder = await taskRepo.findByExternalId(externalId);
        if (holder && holder.id !== byCode.id) {
          return {
            task: null,
            blocked: {
              reason: "ambiguous-identity",
              message: `l'ancora ${externalId} è già di un altro task (${holder.code ?? holder.id}): togli existingCode oppure cambia la key`,
            },
          };
        }
      }
      return { task: byCode, blocked: null };
    }
  }
  const anchors = [externalId];
  if (source.previousRef) anchors.push(buildTaskExternalId(source.previousRef, task.key));
  for (const anchor of anchors) {
    try {
      const found = await getTaskByExternalId(actor, anchor);
      if (found) return { task: found, blocked: null };
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
      return {
        task: null,
        blocked: {
          reason: "not-accessible",
          message: `l'ancora ${anchor} è già usata da un task che il tuo utente non può vedere: il task non viene né creato né aggiornato`,
        },
      };
    }
  }
  return { task: null, blocked: null };
}

async function prepareTask(
  actor: AuthUser,
  doc: ImportDocumentInput,
  input: ImportTaskInput,
  resolve: RefResolver,
): Promise<TaskDraft> {
  const externalId = buildTaskExternalId(doc.source.ref, input.key);
  const warnings: string[] = [];

  const converted = convertMarkdown(input.descriptionMarkdown);
  warnings.push(...converted.warnings);
  if (converted.html && converted.html.length > TASK_DESCRIPTION_MAX) {
    warnings.push(
      `descrizione troppo lunga (${converted.html.length} caratteri di HTML, massimo ${TASK_DESCRIPTION_MAX}): la scrittura verrà rifiutata`,
    );
  }

  const links = await resolveLinks(resolve, [
    ["client", "clientId", input.clientRef],
    ["project", "projectId", input.projectRef],
    ["assignee", "assignedToId", input.assigneeRef],
    ["column", "columnId", input.columnRef],
  ]);

  // L'assegnazione a un altro utente richiede "manage" sul modulo task
  // (ensureAssignmentAllowed, task.service.ts): senza questo controllo qui, il
  // PermissionDenied scatterebbe all'apply e farebbe fallire l'INTERO task —
  // titolo, descrizione e scadenze compresi. Si degrada la sola assegnazione:
  // `undefined` = campo assente, quindi il merge non tocca l'assegnatario.
  if (
    typeof links.assignedToId === "string" &&
    links.assignedToId !== actor.id &&
    !canAssignToOthers(actor)
  ) {
    warnings.push(
      "assegnatario ignorato: il tuo utente non può assegnare task ad altri (serve il livello «manage» sul modulo task)",
    );
    delete links.assignedToId;
  }

  let unresolved: string | null = null;
  if (links.errors.length > 0) {
    if (doc.onUnresolvedRef === "skip") unresolved = links.errors.join(" ");
    else warnings.push(`collegamento ignorato — ${links.errors.join(" ")}`);
  }

  const lookup = unresolved
    ? { task: null, blocked: null }
    : await lookupExistingTask(actor, doc.source, input, externalId);

  return {
    input,
    externalId,
    existing: lookup.task,
    links,
    descriptionHtml: converted.html,
    estimatedHours: normalizeEstimatedHours(input, warnings),
    warnings,
    unresolved,
    blocked: lookup.blocked,
  };
}

/**
 * Payload per `updateTask` con i SOLI campi che il merge ha dichiarato
 * cambiati — mai un update "a tappeto", che riscriverebbe anche ciò che il
 * documento non nomina. `externalId` non passa mai di qui: si riancora con
 * `setExternalId` (l'update lo esclude apposta dallo schema).
 */
function buildUpdateInput(
  changed: string[],
  values: Record<string, unknown>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const field of changed) {
    if (field === "externalId") continue;
    if (field in values) payload[field] = values[field];
  }
  return payload;
}

/**
 * Valori scrivibili della fotografia del documento, nella forma che
 * `updateTask` si aspetta (`descriptionHtml` → `description`). Una sola
 * definizione, usata dal piano e dal ri-decidere di `applyTaskCreate`: se
 * divergessero, l'update del ramo degradato scriverebbe campi diversi da
 * quelli che il piano aveva mostrato.
 */
function updateValuesFrom(incoming: IncomingTaskState): Record<string, unknown> {
  return {
    title: incoming.title,
    description: incoming.descriptionHtml,
    priority: incoming.priority,
    startDate: incoming.startDate,
    dueDate: incoming.dueDate,
    estimatedHours: incoming.estimatedHours,
    clientId: incoming.clientId,
    projectId: incoming.projectId,
    assignedToId: incoming.assignedToId,
  };
}

function buildTaskEntry(
  draft: TaskDraft,
  workspaceId: string,
  sourcePrefixes: string[],
  lockedDocs: Set<string>,
): TaskPlanEntry {
  const base = {
    key: draft.input.key,
    taskId: draft.existing?.id ?? null,
    code: draft.existing?.code ?? null,
    externalId: draft.externalId,
    subtasks: draft.input.subtasks,
  };

  if (draft.unresolved) {
    return {
      ...base,
      action: "skipped",
      changed: [],
      reason: "unresolved-ref",
      warnings: [...draft.warnings, draft.unresolved],
    };
  }

  if (draft.blocked) {
    return {
      ...base,
      action: "skipped",
      changed: [],
      reason: draft.blocked.reason,
      warnings: [...draft.warnings, draft.blocked.message],
    };
  }

  const incoming: IncomingTaskState = {
    key: draft.input.key,
    externalId: draft.externalId,
    sourcePrefixes,
    title: draft.input.title,
    descriptionHtml: draft.descriptionHtml,
    priority: draft.input.priority,
    startDate: dateFromDayKey(draft.input.startDate),
    dueDate: dateFromDayKey(draft.input.dueDate),
    estimatedHours: draft.estimatedHours,
    assignedToId: draft.links.assignedToId,
    clientId: draft.links.clientId,
    projectId: draft.links.projectId,
    descriptionLocked: draft.existing
      ? lockedDocs.has(buildDocName("task", draft.existing.id, "description"))
      : false,
  };

  const decision = decideTaskAction(draft.existing, incoming);
  const entry: TaskPlanEntry = {
    ...base,
    action: decision.action,
    changed: decision.changed,
    reason: decision.reason,
    warnings: [...draft.warnings, ...decision.warnings],
    incoming,
  };

  if (decision.action === "create") {
    entry.createInput = {
      title: draft.input.title,
      description: draft.descriptionHtml,
      // `status` e `columnRef` valgono solo alla creazione: se la colonna non è
      // esplicita, `createTask` la deriva da workspaceId + status.
      status: draft.input.status,
      columnId: draft.links.columnId ?? undefined,
      workspaceId,
      priority: draft.input.priority,
      startDate: dateFromDayKey(draft.input.startDate),
      dueDate: dateFromDayKey(draft.input.dueDate),
      estimatedHours: draft.estimatedHours,
      clientId: draft.links.clientId,
      projectId: draft.links.projectId,
      assignedToId: draft.links.assignedToId,
      externalId: draft.externalId,
    };
  } else if (decision.action !== "skipped") {
    entry.updateInput = buildUpdateInput(decision.changed, updateValuesFrom(incoming));
  }

  if (decision.reason === "collab-locked") {
    entry.lockedDescriptionHtml = draft.descriptionHtml ?? null;
  }

  // `status` e `columnRef` valgono SOLO alla creazione. Restano ignorati —
  // la board vince sullo stato — ma l'esito lo dice: senza, chi legge il piano
  // vede una colonna nel documento e nessuna traccia del perché non è
  // successo niente.
  if (draft.existing && decision.action !== "skipped") {
    const ignorati = [
      draft.input.status !== undefined ? "status" : null,
      draft.input.columnRef !== undefined ? "columnRef" : null,
    ].filter((f): f is string => f !== null);
    if (ignorati.length > 0) {
      entry.warnings.push(
        `${ignorati.join(" e ")} ignorat${ignorati.length > 1 ? "i" : "o"} su un task che esiste già: valgono solo alla creazione (la board vince sullo stato)`,
      );
    }
  }

  // Il workspace non si tocca mai (è territorio della board): il task si
  // aggiorna dov'è, e l'esito lo dice invece di far sparire l'informazione.
  if (
    draft.existing &&
    decision.action !== "skipped" &&
    draft.existing.workspaceId !== workspaceId
  ) {
    entry.warnings.push(
      `task ${draft.existing.code ?? draft.existing.id} in un altro workspace: il contenuto si aggiorna sul posto, la board non cambia`,
    );
  }

  return entry;
}

// --- Piano: nota ---------------------------------------------------------------

interface NoteDraft {
  input: ImportNoteInput;
  externalId: string;
  existing: NoteData | null;
  links: ResolvedLinks;
  contentHtml: string;
  allowedViewerIds: string[];
  warnings: string[];
  unresolved: string | null;
  /** Ancora già usata da una nota che l'attore non può vedere (vedi TaskLookup). */
  blocked: string | null;
  /** false quando la nota esiste ma l'attore non può modificarla (canEditNote). */
  editable: boolean;
}

async function prepareNote(
  actor: AuthUser,
  doc: ImportDocumentInput,
  input: ImportNoteInput,
  resolve: RefResolver,
): Promise<NoteDraft> {
  const externalId = buildNoteExternalId(doc.source.ref);
  const warnings: string[] = [];

  const converted = convertMarkdown(input.contentMarkdown);
  warnings.push(...converted.warnings);

  const links = await resolveLinks(resolve, [
    ["client", "clientId", input.clientRef],
    ["project", "projectId", input.projectRef],
    ["folder", "folderId", input.folderRef],
  ]);

  const allowedViewerIds: string[] = [];
  for (const ref of input.allowedViewerRefs ?? []) {
    const result = await resolve("assignee", ref);
    if (result.ok) allowedViewerIds.push(result.id);
    else links.errors.push(result.message);
  }

  let unresolved: string | null = null;
  if (links.errors.length > 0) {
    if (doc.onUnresolvedRef === "skip") unresolved = links.errors.join(" ");
    else warnings.push(`collegamento ignorato — ${links.errors.join(" ")}`);
  }

  // Stessa cattura del lookup dei task: `getNoteByExternalId` lancia NotFound
  // su una nota esistente ma non visibile (privacy vera, nessun bypass
  // owner/admin) — tipicamente una nota importata come `private` da un altro
  // attore. Senza, l'intero import morirebbe qui, anche in `mode: "plan"`.
  let existing: NoteData | null = null;
  let blocked: string | null = null;
  if (!unresolved) {
    const anchors = [externalId];
    if (doc.source.previousRef) anchors.push(buildNoteExternalId(doc.source.previousRef));
    for (const anchor of anchors) {
      try {
        existing = await getNoteByExternalId(actor, anchor);
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
        blocked = `l'ancora ${anchor} è già usata da una nota che il tuo utente non può vedere: la nota non viene né creata né aggiornata`;
        break;
      }
      if (existing) break;
    }
  }

  return {
    input,
    externalId,
    existing,
    links,
    contentHtml: converted.html ?? EMPTY_HTML,
    allowedViewerIds,
    warnings,
    unresolved,
    blocked,
    // Visibile non vuol dire modificabile: su una nota di un altro attore
    // `updateNote` rifiuterebbe all'apply, con un messaggio che non dice
    // perché. Si decide nel piano, dove l'umano lo legge prima.
    editable: existing ? canEditNote(actor, existing) : true,
  };
}

function buildNoteEntry(draft: NoteDraft, lockedDocs: Set<string>): NotePlanEntry {
  const base = {
    noteId: draft.existing?.id ?? null,
    externalId: draft.externalId,
    visibility: {
      isPublic: draft.input.visibility === "public",
      allowedViewerIds: draft.allowedViewerIds,
    },
    clientId: draft.links.clientId ?? null,
  };

  if (draft.unresolved) {
    return {
      ...base,
      action: "skipped",
      changed: [],
      reason: "unresolved-ref",
      warnings: [...draft.warnings, draft.unresolved],
    };
  }

  if (draft.blocked) {
    return {
      ...base,
      action: "skipped",
      changed: [],
      reason: "not-accessible",
      warnings: [...draft.warnings, draft.blocked],
    };
  }

  if (!draft.editable) {
    return {
      ...base,
      action: "skipped",
      changed: [],
      reason: "not-editable",
      warnings: [
        ...draft.warnings,
        "la nota esiste ma il tuo utente non può modificarla: chiedi all'autore di condividerla, oppure importa il documento con un altro source.ref",
      ],
    };
  }

  const decision = decideNoteAction(draft.existing, {
    title: draft.input.title,
    contentHtml: draft.contentHtml,
    contentLocked: draft.existing
      ? lockedDocs.has(buildDocName("note", draft.existing.id))
      : false,
  });

  const entry: NotePlanEntry = {
    ...base,
    action: decision.action,
    changed: decision.changed,
    reason: decision.reason,
    warnings: [...draft.warnings, ...decision.warnings],
  };

  // La nota non ha `adopt` né `rekey` (nessun codice naturale), ma l'ancora va
  // riallineata comunque quando è stata trovata col `previousRef`: senza,
  // il run successivo non la ritroverebbe e ne creerebbe una seconda.
  if (
    decision.action !== "skipped" &&
    draft.existing &&
    draft.existing.externalId !== draft.externalId
  ) {
    entry.changed = [...entry.changed, "externalId"];
    if (entry.action === "unchanged") entry.action = "update";
  }

  if (decision.action === "create") {
    entry.createInput = {
      title: draft.input.title,
      content: draft.contentHtml,
      // `createNoteSchema` non accetta null su questi campi (sono optionalString):
      // alla creazione "azzera" e "assente" coincidono.
      clientId: draft.links.clientId ?? undefined,
      projectId: draft.links.projectId ?? undefined,
      folderId: draft.links.folderId ?? undefined,
      externalId: draft.externalId,
    };
  } else if (entry.action === "update") {
    entry.updateInput = buildUpdateInput(entry.changed, {
      title: draft.input.title,
      content: draft.contentHtml,
    });
  }

  if (decision.reason === "collab-locked") {
    // Le note non hanno commenti: qui il testo trattenuto resta solo un avviso.
    entry.lockedContentHtml = draft.contentHtml;
  }

  // La visibilità si imposta solo alla creazione (`setNoteVisibility` la può
  // cambiare solo l'autore, canSetNoteVisibility): su una nota già importata
  // il documento non la ridecide. Restava ignorata in silenzio; ora l'esito lo
  // dice, perché "ho scritto visibility: private e la nota è pubblica" è
  // esattamente il tipo di scoperta che non deve avvenire per caso.
  if (draft.existing && entry.action !== "skipped") {
    const attuale = draft.existing;
    const richiesta = base.visibility;
    const uguale =
      attuale.isPublic === richiesta.isPublic &&
      attuale.allowedViewerIds.length === richiesta.allowedViewerIds.length &&
      richiesta.allowedViewerIds.every((id) => attuale.allowedViewerIds.includes(id));
    if (!uguale) {
      entry.warnings.push(
        "visibilità non modificata: vale quella impostata alla creazione della nota (solo l'autore può cambiarla, dalla scheda della nota)",
      );
    }
  }

  return entry;
}

// --- planImport ----------------------------------------------------------------

/** Chiave del documento ricavata da un externalId ("claude:docs/x.md#auth" → "auth"). */
function keyOfExternalId(externalId: string): string {
  const hash = externalId.lastIndexOf("#");
  return hash >= 0 ? externalId.slice(hash + 1) : externalId;
}

/**
 * Risolve i ref, legge lo stato di HUB e produce azioni tipizzate. Non scrive
 * nulla: è lo stesso piano che `apply` esegue e che `mode: "plan"` restituisce.
 */
export async function planImport(actor: AuthUser, input: unknown): Promise<ImportPlan> {
  requirePermission(canImportDocuments(actor));
  const doc = importDocumentSchema.parse(input);

  // Il workspace è la destinazione: un ref non risolvibile qui è fatale a
  // prescindere da `onUnresolvedRef` — non c'è un import "senza board".
  const workspace = await resolveWorkspaceRef(actor, doc.workspaceRef);
  const resolve = createRefResolver(actor, workspace.id, doc.onUnresolvedRef);

  const sourcePrefixes = [buildSourcePrefix(doc.source.ref)];
  if (doc.source.previousRef) sourcePrefixes.push(buildSourcePrefix(doc.source.previousRef));

  // In sequenza, non in parallelo: i resolver condividono la cache dei ref e
  // un Promise.all rifarebbe la stessa lista N volte.
  const drafts: TaskDraft[] = [];
  for (const task of doc.tasks) {
    drafts.push(await prepareTask(actor, doc, task, resolve));
  }
  const noteDraft = doc.note ? await prepareNote(actor, doc, doc.note, resolve) : null;

  // Due voci che risolvono allo STESSO task (tipicamente una per `existingCode`
  // e una per l'ancora): scriverle entrambe farebbe dipendere il risultato
  // dall'ordine, e la seconda riancorerebbe via il task dalla prima. Lo dice il
  // piano, invece di lasciarlo scoprire alla scrittura. Lo schema già rifiuta
  // key e existingCode duplicati: qui resta il caso misto, che il contratto da
  // solo non può vedere.
  const claimed = new Map<string, string>();
  for (const draft of drafts) {
    if (!draft.existing || draft.blocked) continue;
    const first = claimed.get(draft.existing.id);
    if (first === undefined) {
      claimed.set(draft.existing.id, draft.input.key);
      continue;
    }
    draft.blocked = {
      reason: "ambiguous-identity",
      message: `punta allo stesso task (${draft.existing.code ?? draft.existing.id}) della voce "${first}": una sola voce per task`,
    };
    draft.existing = null;
  }

  // Guardia CollabDoc: UNA query per tutti i docName dell'import (fino a 51),
  // non una per task. Scrivere un campo Yjs che ha già un documento vivo
  // significa vederlo sparire al primo write-back del sidecar, senza errore.
  const docNames = drafts
    .filter((d) => d.existing)
    .map((d) => buildDocName("task", d.existing!.id, "description"));
  if (noteDraft?.existing) docNames.push(buildDocName("note", noteDraft.existing.id));
  const lockedDocs = await collabDocsExist(docNames);

  const tasks = drafts.map((draft) =>
    buildTaskEntry(draft, workspace.id, sourcePrefixes, lockedDocs),
  );
  const note = noteDraft ? buildNoteEntry(noteDraft, lockedDocs) : null;

  // Orfani: ancorati a questo documento (o al suo nome precedente) ma assenti
  // dal payload. Solo elencati, mai archiviati in automatico — un documento
  // riscritto male non deve poter svuotare la board.
  const matchedIds = new Set(drafts.filter((d) => d.existing).map((d) => d.existing!.id));
  const anchored = new Map<string, TaskData>();
  for (const prefix of sourcePrefixes) {
    for (const task of await listTasksByExternalIdPrefix(actor, prefix)) {
      anchored.set(task.id, task);
    }
  }
  const orphans: OrphanTask[] = [...anchored.values()]
    .filter((t) => !matchedIds.has(t.id) && !t.deletedAt && !t.archivedAt)
    .map((t) => ({
      key: keyOfExternalId(t.externalId ?? ""),
      code: t.code,
      title: t.title,
      status: t.status,
    }));

  const warnings: string[] = [];
  // "Zero match": il documento dichiara task, nessuno esiste già, e in HUB non
  // c'è traccia di questo prefisso. È il sintomo di una rinomina non
  // dichiarata, dove creare N task significa duplicare la board. Avviso
  // informativo: `plan` è il default proprio per farlo vedere prima.
  if (
    doc.tasks.length > 0 &&
    matchedIds.size === 0 &&
    anchored.size === 0 &&
    !doc.source.previousRef &&
    tasks.some((t) => t.action === "create")
  ) {
    warnings.push(
      `nessuno dei ${doc.tasks.length} task del documento risulta già in HUB: se il documento è stato rinominato, ripassa con source.previousRef (il percorso precedente) per riancorare i task esistenti invece di crearne di nuovi`,
    );
  }

  return {
    mode: doc.mode,
    source: {
      ref: doc.source.ref,
      title: doc.source.title,
      revision: doc.source.revision ?? null,
      previousRef: doc.source.previousRef ?? null,
    },
    workspace: { id: workspace.id, name: workspace.name, key: workspace.key },
    note,
    tasks,
    orphans,
    warnings,
  };
}

// --- applyImport ----------------------------------------------------------------

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "code" in error && error.code === "P2002"
  );
}

/**
 * Create degradata in update per un import concorrente: fra il piano e la
 * scrittura un altro run ha creato lo stesso externalId (l'unique è globale).
 *
 * Il task appena riletto **ripassa dal merge** invece di ricevere un update
 * costruito dal solo `createInput`: quello sarebbe un update cieco, e su un
 * record che nel frattempo è diventato di qualcun altro scavalcherebbe le due
 * guardie che contano — l'assegnatario umano (che verrebbe sovrascritto) e il
 * CollabDoc (la descrizione verrebbe scritta in colonna e sparirebbe al primo
 * write-back del sidecar). `decideTaskAction` è la stessa funzione del piano,
 * quindi l'esito è quello che il piano avrebbe deciso vedendo questo task.
 */
async function degradeToUpdate(actor: AuthUser, entry: TaskPlanEntry): Promise<void> {
  let existing: TaskData | null = null;
  try {
    existing = await getTaskByExternalId(actor, entry.externalId);
  } catch (error) {
    // Non visibile all'attore: per l'import è indistinguibile da "occupato".
    if (!(error instanceof NotFoundError)) throw error;
  }
  if (!existing) {
    throw new ConflictError(`externalId ${entry.externalId} già in uso da un record non leggibile`);
  }

  entry.taskId = existing.id;
  entry.code = existing.code;
  delete entry.createInput;
  entry.warnings.push("creato da un import concorrente nel frattempo: aggiornato invece che creato");

  const incoming = entry.incoming;
  if (!incoming) {
    // Difensivo: una voce `create` porta sempre la sua fotografia.
    entry.action = "unchanged";
    entry.changed = [];
    return;
  }

  // La guardia CollabDoc del piano non conosceva questo id (il task non
  // esisteva ancora): si rilegge per il solo docName che serve.
  const docName = buildDocName("task", existing.id, "description");
  const locked = await collabDocsExist([docName]);
  const decision = decideTaskAction(existing, { ...incoming, descriptionLocked: locked.has(docName) });

  entry.action = decision.action;
  entry.changed = decision.changed;
  entry.reason = decision.reason;
  entry.warnings.push(...decision.warnings);
  entry.updateInput =
    decision.action === "skipped"
      ? undefined
      : buildUpdateInput(decision.changed, updateValuesFrom(incoming));
  if (decision.reason === "collab-locked") {
    entry.lockedDescriptionHtml = incoming.descriptionHtml ?? null;
  }
}

async function applyTaskCreate(actor: AuthUser, entry: TaskPlanEntry): Promise<void> {
  try {
    const created = await createTask(actor, entry.createInput ?? {}, { skipBoardPublish: true });
    entry.taskId = created.id;
    entry.code = created.code;
    return;
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
  }
  await degradeToUpdate(actor, entry);
}

/** Scritture su un task che esiste già: prima l'ancora, poi i campi. */
async function writeExistingTask(actor: AuthUser, entry: TaskPlanEntry): Promise<void> {
  if (!entry.taskId) return;
  // Prima l'ancora, poi i campi: se l'update fallisce, il task resta comunque
  // agganciato al documento e il run successivo riprende da lì.
  if (entry.action === "rekey" || entry.action === "adopt") {
    await taskRepo.setExternalId(entry.taskId, entry.externalId);
  }
  const updateInput = entry.updateInput ?? {};
  // Un `update` con `reason: "collab-locked"` e nessun campo scrivibile non ha
  // niente da scrivere: la sola cosa da fare è depositare il commento.
  if (Object.keys(updateInput).length === 0) return;
  const updated = await updateTask(actor, entry.taskId, updateInput, { skipBoardPublish: true });
  entry.code = updated.code;
}

async function applyTaskWrite(actor: AuthUser, entry: TaskPlanEntry): Promise<void> {
  if (entry.action === "create") {
    await applyTaskCreate(actor, entry);
    // Create riuscita: niente altro da scrivere. Se invece è degradata,
    // l'azione è cambiata e si prosegue con la scrittura decisa dal merge.
    if (entry.action === "create") return;
  }
  if (entry.action === "skipped") return;
  await writeExistingTask(actor, entry);
}

/**
 * Il corpo non si sovrascrive quando il task è aperto nell'editor
 * collaborativo, ma il testo nuovo non si butta: finisce come commento, così
 * l'umano vede la versione proposta accanto alla propria e arbitra.
 *
 * **Una volta sola**: finché il CollabDoc esiste, ogni run ridecide
 * `collab-locked` e senza questo controllo rideposita lo stesso testo — un
 * task aperto in editor accumulerebbe un commento identico a ogni import. Si
 * confronta con l'ULTIMO commento dell'attore: se il documento cambia, il body
 * cambia e il commento nuovo viene depositato; se cambia e poi torna indietro,
 * in mezzo c'è un commento diverso e il ripristino è informazione vera.
 *
 * Best-effort a sé: un commento rifiutato (per esempio più lungo del limite di
 * `createCommentSchema`) non deve far risultare fallito un task già scritto.
 */
async function depositLockedDescription(
  actor: AuthUser,
  entry: TaskPlanEntry,
  source: ImportSourceInfo,
): Promise<void> {
  if (!entry.lockedDescriptionHtml || !entry.taskId) return;
  const revision = source.revision ? ` (rev ${escapeHtml(source.revision)})` : "";
  const body = `<p><strong>Dal documento ${escapeHtml(source.ref)}${revision}</strong></p>${entry.lockedDescriptionHtml}`;
  try {
    const comments = await listComments(actor, {
      entityType: "task",
      entityId: entry.taskId,
    });
    const lastOwn = comments.filter((c) => c.authorId === actor.id).at(-1);
    if (lastOwn?.body === body) {
      entry.warnings.push(
        "descrizione già depositata come commento in un run precedente: non ripetuta",
      );
      return;
    }
    await createComment(actor, { entityType: "task", entityId: entry.taskId, body });
  } catch (error) {
    entry.warnings.push(
      `descrizione non depositata come commento: ${messageFromError(error)}`,
    );
  }
}

/**
 * Subtask: identità = titolo esatto. Si aggiungono i mancanti, non si
 * cancellano e non si riordinano mai. Gira anche sui task `unchanged` perché
 * i subtask non partecipano alla decisione di merge: altrimenti un subtask
 * aggiunto al documento non atterrerebbe finché non cambia anche altro.
 */
async function syncSubtasks(actor: AuthUser, entry: TaskPlanEntry): Promise<void> {
  if (!entry.taskId || !entry.subtasks || entry.subtasks.length === 0) return;
  try {
    const existing = await listSubtasks(actor, entry.taskId);
    const titles = new Set(existing.map((s) => s.title));
    for (const title of entry.subtasks) {
      if (titles.has(title)) continue;
      await createSubtask(actor, { taskId: entry.taskId, title });
      titles.add(title);
    }
  } catch (error) {
    entry.warnings.push(`subtask non sincronizzati: ${messageFromError(error)}`);
  }
}

async function applyNote(actor: AuthUser, entry: NotePlanEntry): Promise<void> {
  if (entry.action === "skipped" || entry.action === "unchanged") return;
  try {
    if (entry.action === "create") {
      const note = await createNote(actor, entry.createInput ?? {});
      entry.noteId = note.id;
      const visibility = entry.visibility;
      // Le note nascono private: senza questo passaggio una nota importata dal
      // service account non la vedrebbe nessun altro (privacy vera, nessun
      // bypass owner/admin). Errore a sé: la nota c'è già, dirla "non creata"
      // sarebbe falso — resta creata e invisibile, e il warning lo dice.
      if (visibility && (visibility.isPublic || visibility.allowedViewerIds.length > 0)) {
        try {
          await setNoteVisibility(actor, note.id, visibility);
        } catch (error) {
          entry.warnings.push(
            `nota creata ma visibilità non impostata (resta privata): ${messageFromError(error)}`,
          );
        }
      }
      return;
    }
    if (!entry.noteId) return;
    if (entry.changed.includes("externalId")) {
      await noteRepo.setExternalId(entry.noteId, entry.externalId);
    }
    const updateInput = entry.updateInput ?? {};
    if (Object.keys(updateInput).length > 0) {
      await updateNote(actor, entry.noteId, updateInput);
    }
  } catch (error) {
    entry.action = "skipped";
    entry.reason = "apply-failed";
    entry.warnings.push(`applicazione fallita: ${messageFromError(error)}`);
  }
}

/**
 * Esegue il piano. **In sequenza, mai `Promise.all`**: ogni `createTask`
 * incrementa il contatore del workspace nella propria transazione, e
 * parallelizzare serializzerebbe comunque sul lock aggiungendo solo contesa
 * (rischio 4).
 *
 * **Continue-on-error**: `applyImport` non può essere una transazione unica,
 * quindi un task che fallisce diventa `skipped: "apply-failed"` e il resto
 * prosegue. Funziona perché l'operazione è idempotente: ri-eseguire l'import
 * completa il lavoro senza duplicare nulla, e l'esito dice cosa manca
 * (rischio 2). Muta le voci del piano: l'esito riporta le azioni *effettive*.
 */
export async function applyImport(actor: AuthUser, plan: ImportPlan): Promise<ImportOutcome> {
  for (const entry of plan.tasks) {
    if (entry.action !== "skipped" && entry.action !== "unchanged") {
      try {
        await applyTaskWrite(actor, entry);
      } catch (error) {
        entry.action = "skipped";
        entry.reason = "apply-failed";
        entry.warnings.push(`applicazione fallita: ${messageFromError(error)}`);
        continue;
      }
      await depositLockedDescription(actor, entry, plan.source);
    }
    // Un task saltato non si tocca in nessun modo: nemmeno i subtask, che
    // altrimenti finirebbero su un task cancellato, archiviato o di un altro
    // documento. Il controllo va QUI e non in cima al giro, perché
    // `applyTaskWrite` può aver appena degradato una create in `skipped` (un
    // import concorrente ha creato quel task e nel frattempo è archiviato,
    // cancellato o ancorato a un altro documento).
    if (entry.action !== "skipped") await syncSubtasks(actor, entry);
  }

  if (plan.note) await applyNote(actor, plan.note);

  // Un solo bump SSE a fine import invece di N: le scritture sono passate da
  // `skipBoardPublish` apposta (§ 1.3 dell'epic).
  await publishBoardChange(plan.workspace.id);

  const outcome = toOutcome(plan);
  const codes = outcome.tasks.map((t) => t.code).filter((c): c is string => c !== null);

  await writeAuditLog({
    ...auditActor(actor),
    action: "doc_import.applied",
    entityType: "DocImport",
    entityId: plan.source.ref,
    after: {
      source: plan.source.ref,
      title: plan.source.title,
      revision: plan.source.revision,
      workspace: plan.workspace.key ?? plan.workspace.id,
      summary: outcome.summary,
      codes,
    },
  });

  // Timeline solo quando il documento ha un cliente: è la vista per cliente,
  // un import senza clientRef non le appartiene.
  const clientId = plan.note?.clientId;
  if (clientId) {
    await recordTimelineEvent({
      entityType: "DocImport",
      entityId: plan.source.ref,
      clientId,
      type: "doc_import",
      title: `Import documento: ${plan.source.title}`,
      metadata: { codes },
      createdById: actor.id,
    });
  }

  return outcome;
}

/**
 * Ingresso unico del connettore: valida una volta sola (dentro `planImport`) e
 * smista su `mode`. `plan` è il default del contratto — l'umano vede cosa
 * succederebbe prima che succeda.
 */
export async function importDocument(
  actor: AuthUser,
  input: unknown,
): Promise<ImportOutcome> {
  const plan = await planImport(actor, input);
  if (plan.mode === "plan") return toOutcome(plan);
  return applyImport(actor, plan);
}
