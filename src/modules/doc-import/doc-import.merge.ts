import type { TaskPriority, TaskStatus } from "@/generated/prisma/client";
import type { NoteActionKind, PlanReason, TaskActionKind } from "./doc-import.types";

/**
 * Motore di merge del doc-import: **funzioni pure, zero I/O**.
 *
 * Qui vive la policy "la board vince sullo stato, il documento vince sul
 * contenuto" (docs/epic/connettore-claude-mcp.md, § "Policy di merge"). Niente
 * import da repository o service: chi chiama risolve i ref, legge lo stato,
 * converte il markdown in HTML e passa due fotografie; questo modulo decide.
 * È la parte che si può testare per intero senza database e senza mock.
 */

export interface ExistingTaskState {
  id: string;
  code: string | null;
  externalId: string | null;
  title: string;
  /** HTML canonico salvato in colonna (proiezione del campo collaborativo). */
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  startDate: Date | null;
  dueDate: Date | null;
  estimatedHours: number | null;
  assignedToId: string | null;
  clientId: string | null;
  projectId: string | null;
  workspaceId: string | null;
  archivedAt: Date | null;
  deletedAt: Date | null;
}

export interface IncomingTaskState {
  key: string;
  /** externalId atteso, già costruito con buildTaskExternalId. */
  externalId: string;
  /**
   * Prefissi degli externalId che appartengono a questo documento: quello
   * corrente e, se il documento è stato rinominato, quello di `previousRef`.
   * Serve a distinguere un `rekey` (stesso documento, ancora vecchia) da un
   * task di un ALTRO documento, che non va mai riancorato in automatico.
   */
  sourcePrefixes: string[];
  title: string;
  /** Già convertito con markdownToHtml. `undefined` = campo assente nel documento. */
  descriptionHtml?: string | null;
  priority?: TaskPriority;
  startDate?: Date | null;
  dueDate?: Date | null;
  estimatedHours?: number | null;
  /** Già risolti dai ref. `undefined` = assente nel documento. */
  assignedToId?: string | null;
  clientId?: string | null;
  projectId?: string | null;
  /** true se esiste un CollabDoc per `task:<id>:description`. */
  descriptionLocked: boolean;
}

export interface TaskDecision {
  action: TaskActionKind;
  changed: string[];
  reason?: PlanReason;
  warnings: string[];
}

/**
 * Confronto delle date a precisione giorno: il documento porta "YYYY-MM-DD" e
 * HUB salva quel giorno come mezzanotte UTC (stessa coercizione usata dal
 * planner e da `z.coerce.date()` altrove). Confrontare gli istanti farebbe
 * risultare "diverso" un giorno identico salvato con un orario qualsiasi.
 */
function dayKey(date: Date | null): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

/**
 * Semantica a tre stati su un singolo campo: `undefined` non si confronta
 * nemmeno (il valore in HUB resta), `null` azzera, un valore imposta.
 * Ritorna true se il campo va scritto.
 */
function diverges<T>(incoming: T | null | undefined, existing: T | null): boolean {
  if (incoming === undefined) return false;
  return incoming !== existing;
}

function datesDiverge(incoming: Date | null | undefined, existing: Date | null): boolean {
  if (incoming === undefined) return false;
  return dayKey(incoming) !== dayKey(existing);
}

/** Un externalId appartiene a questo documento se ne porta uno dei prefissi noti. */
function belongsToDocument(externalId: string, sourcePrefixes: string[]): boolean {
  return sourcePrefixes.some((prefix) => externalId.startsWith(prefix));
}

/**
 * Campi di contenuto che l'import aggiorna su un task esistente.
 *
 * Mai toccati (e infatti assenti da IncomingTaskState): `status`, `columnId`,
 * `sortOrder`, `plannerOrder`, `workspaceId`, `ownerId`, `archivedAt`,
 * `actualHours`, `code`. Sono territorio della board e di chi ci lavora.
 */
function diffContent(
  existing: ExistingTaskState,
  incoming: IncomingTaskState,
): { changed: string[]; warnings: string[]; reason?: PlanReason } {
  const changed: string[] = [];
  const warnings: string[] = [];
  let reason: PlanReason | undefined;

  if (existing.title !== incoming.title) changed.push("title");

  // Il corpo è un campo Yjs: se esiste già un CollabDoc, scriverlo in colonna
  // significa vederlo sparire al primo write-back del sidecar, senza errore.
  // Gli ALTRI campi si aggiornano comunque — il titolo non è collaborativo.
  if (diverges(incoming.descriptionHtml, existing.description)) {
    if (incoming.descriptionLocked) {
      reason = "collab-locked";
      warnings.push(
        "descrizione non sovrascritta: il task è aperto nell'editor collaborativo (il testo nuovo viene depositato come commento)",
      );
    } else {
      changed.push("description");
    }
  }

  if (diverges(incoming.priority, existing.priority)) changed.push("priority");
  if (datesDiverge(incoming.startDate, existing.startDate)) changed.push("startDate");
  if (datesDiverge(incoming.dueDate, existing.dueDate)) changed.push("dueDate");
  if (diverges(incoming.estimatedHours, existing.estimatedHours)) {
    changed.push("estimatedHours");
  }
  if (diverges(incoming.clientId, existing.clientId)) changed.push("clientId");
  if (diverges(incoming.projectId, existing.projectId)) changed.push("projectId");

  // L'assegnazione è territorio umano quanto la colonna: l'import assegna solo
  // i task liberi. Su un task già assegnato non cambia e non toglie nulla,
  // nemmeno con un null esplicito — altrimenti una riassegnazione fatta sulla
  // board verrebbe annullata dal primo doc rigenerato col vecchio nome.
  if (incoming.assignedToId !== undefined && existing.assignedToId !== incoming.assignedToId) {
    if (existing.assignedToId === null) {
      if (incoming.assignedToId !== null) changed.push("assignedToId");
    } else {
      // `reason` è singola: "collab-locked" ha la precedenza perché è la
      // divergenza che l'umano deve arbitrare. Il warning c'è comunque.
      if (reason === undefined) reason = "assignee-kept";
      warnings.push(
        "assegnatario mantenuto: l'import non riassegna né libera un task già assegnato",
      );
    }
  }

  return { changed, warnings, reason };
}

/**
 * Decide cosa fare di un task del documento date la fotografia di HUB
 * (`existing`, già risolta per externalId o per `existingCode`) e quella del
 * documento (`incoming`). Tabella di decisione in § "Policy di merge".
 */
export function decideTaskAction(
  existing: ExistingTaskState | null,
  incoming: IncomingTaskState,
): TaskDecision {
  // Non esiste: si crea. `changed` resta vuoto — è tutto nuovo, elencare i
  // campi non aggiungerebbe informazione al piano.
  if (!existing) return { action: "create", changed: [], warnings: [] };

  // Un task cancellato non si ricrea mai: un umano l'ha buttato, e comunque il
  // vincolo unique sull'externalId è globale (il lookup lo vede anche da
  // cancellato, apposta per non far esplodere la create con un P2002).
  if (existing.deletedAt) {
    return {
      action: "skipped",
      changed: [],
      reason: "deleted",
      warnings: [`task ${existing.code ?? existing.id} eliminato in HUB: non viene ricreato`],
    };
  }

  if (existing.archivedAt) {
    return {
      action: "skipped",
      changed: [],
      reason: "archived",
      warnings: [`task ${existing.code ?? existing.id} archiviato in HUB: non viene modificato`],
    };
  }

  // Guardia sull'adozione: senza, `existingCode` sarebbe un modo per "rubare"
  // task arbitrari — un documento che dichiara un codice qualsiasi ne
  // riscriverebbe il contenuto.
  const anchor = existing.externalId;
  const anchorMismatch = anchor !== null && anchor !== incoming.externalId;
  if (anchorMismatch && !belongsToDocument(anchor, incoming.sourcePrefixes)) {
    return {
      action: "skipped",
      changed: [],
      reason: "foreign-external-id",
      warnings: [
        `task ${existing.code ?? existing.id} già ancorato a un altro documento (${anchor}): non viene riancorato in automatico`,
      ],
    };
  }

  const { changed, warnings, reason } = diffContent(existing, incoming);

  // Ancora da riallineare: documento rinominato o key cambiata. È un'azione a
  // sé anche quando nessun campo diverge, perché una scrittura c'è comunque.
  if (anchorMismatch) {
    return { action: "rekey", changed: [...changed, "externalId"], reason, warnings };
  }

  // Trovato per codice e mai ancorato: il documento lo prende in carico.
  // Azione distinta da `update` perché nel piano l'umano deve poterlo vedere.
  if (anchor === null) {
    return { action: "adopt", changed: [...changed, "externalId"], reason, warnings };
  }

  if (changed.length === 0 && reason === undefined) {
    return { action: "unchanged", changed: [], warnings };
  }
  return { action: "update", changed, reason, warnings };
}

// --- Nota del documento ---

export interface ExistingNoteState {
  id: string;
  title: string | null;
  /** HTML canonico salvato in colonna. */
  content: string;
  deletedAt: Date | null;
}

export interface IncomingNoteState {
  /** `undefined` = titolo assente nel documento (non toccare). */
  title?: string | null;
  /** Già convertito con markdownToHtml. */
  contentHtml: string;
  /** true se esiste un CollabDoc per `note:<id>`. */
  contentLocked: boolean;
}

export interface NoteDecision {
  action: NoteActionKind;
  changed: string[];
  reason?: PlanReason;
  warnings: string[];
}

/**
 * Stessa policy dei task, su una superficie più piccola: la nota non ha codice
 * naturale (niente `adopt`) e `updateNoteSchema` espone solo titolo e
 * contenuto, quindi i collegamenti restano quelli decisi alla creazione.
 */
export function decideNoteAction(
  existing: ExistingNoteState | null,
  incoming: IncomingNoteState,
): NoteDecision {
  if (!existing) return { action: "create", changed: [], warnings: [] };

  if (existing.deletedAt) {
    return {
      action: "skipped",
      changed: [],
      reason: "deleted",
      warnings: ["nota eliminata in HUB: non viene ricreata"],
    };
  }

  const changed: string[] = [];
  const warnings: string[] = [];
  let reason: PlanReason | undefined;

  if (diverges(incoming.title, existing.title)) changed.push("title");

  if (existing.content !== incoming.contentHtml) {
    if (incoming.contentLocked) {
      reason = "collab-locked";
      warnings.push(
        "contenuto non sovrascritto: la nota è aperta nell'editor collaborativo",
      );
    } else {
      changed.push("content");
    }
  }

  if (changed.length === 0 && reason === undefined) {
    return { action: "unchanged", changed: [], warnings };
  }
  return { action: "update", changed, reason, warnings };
}
