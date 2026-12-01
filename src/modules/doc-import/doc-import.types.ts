import type { z } from "zod";
import type { TaskStatus } from "@/generated/prisma/client";
import type { IncomingTaskState } from "./doc-import.merge";
import type {
  docSourceSchema,
  importDocumentSchema,
  importNoteSchema,
  importTaskSchema,
} from "./doc-import.schema";

export type DocSourceInput = z.infer<typeof docSourceSchema>;
export type ImportTaskInput = z.infer<typeof importTaskSchema>;
export type ImportNoteInput = z.infer<typeof importNoteSchema>;
export type ImportDocumentInput = z.infer<typeof importDocumentSchema>;

export type ImportMode = ImportDocumentInput["mode"];
export type UnresolvedRefPolicy = ImportDocumentInput["onUnresolvedRef"];

/**
 * Esito deciso per un task del documento.
 *   - `create`    — non esiste in HUB
 *   - `update`    — esiste e almeno un campo di contenuto diverge
 *   - `unchanged` — esiste e coincide: nessuna scrittura, nessun audit, nessun publish
 *   - `skipped`   — esiste ma non va toccato (vedi `reason`)
 *   - `rekey`     — esiste con un'ancora diversa dello stesso documento (doc rinominato
 *                   o key cambiata): si riallinea l'externalId e si aggiornano i campi
 *   - `adopt`     — trovato per `existingCode` e mai ancorato: il documento lo prende in
 *                   carico. Azione distinta da `update` perché l'umano deve vederlo nel piano
 */
export type TaskActionKind =
  | "create"
  | "update"
  | "unchanged"
  | "skipped"
  | "rekey"
  | "adopt";

/** La nota non ha né codice naturale né adozione: solo il ciclo di vita base. */
export type NoteActionKind = "create" | "update" | "unchanged" | "skipped";

/**
 * Perché un'azione è quella che è. Non tutte le reason implicano `skipped`:
 * `collab-locked` e `assignee-kept` accompagnano un `update` che ha lasciato
 * indietro un campo (il corpo collaborativo, l'assegnatario umano).
 */
export type PlanReason =
  | "archived"
  | "deleted"
  | "collab-locked"
  | "unresolved-ref"
  | "foreign-external-id"
  | "assignee-kept"
  | "apply-failed"
  /**
   * L'ancora punta a un record che esiste ma che l'attore non può vedere (una
   * nota importata privata, un task reso privato da qualcuno). Non è un errore
   * dell'import: la voce si salta e le altre proseguono — l'externalId è unique
   * globale, quindi ricrearla non sarebbe comunque possibile.
   */
  | "not-accessible"
  /**
   * La nota esiste ed è visibile, ma l'attore non può modificarla (non è
   * l'autore, non è fra i viewer autorizzati, e "manage" non entra sulle note
   * private). Il piano lo dice prima invece di far scoprire il divieto a
   * scrittura già tentata.
   */
  | "not-editable"
  /**
   * Due identità che si contendono lo stesso record: l'ancora attesa è già di
   * un altro task, oppure due voci del documento puntano allo stesso task (una
   * per `existingCode`, l'altra per l'ancora). Scriverle entrambe farebbe
   * dipendere il risultato dall'ordine, quindi la seconda si salta.
   */
  | "ambiguous-identity";

export interface TaskPlanEntry {
  /** Chiave del task nel documento, come scritta dall'autore. */
  key: string;
  action: TaskActionKind;
  /** Id del task esistente; null per `create`. */
  taskId: string | null;
  /** Codice HUB ("HUB-42"), popolato anche in `plan` se il task esiste già. */
  code: string | null;
  /** L'externalId atteso a fine import (cioè post-rekey). */
  externalId: string;
  /** Campi che cambiano. Vuoto per `unchanged`, `skipped` e `create`. */
  changed: string[];
  reason?: PlanReason;
  warnings: string[];
  /** Payload pronto per `createTask` (solo `create`). Interno: non esce dall'API. */
  createInput?: Record<string, unknown>;
  /** Payload pronto per `updateTask` (`update`/`adopt`/`rekey`). Interno. */
  updateInput?: Record<string, unknown>;
  /**
   * Descrizione nuova che NON è stata scritta perché il campo è collaborativo
   * e ha già un CollabDoc: il service la deposita come commento sul task, così
   * nulla si perde e l'umano arbitra. Interno.
   */
  lockedDescriptionHtml?: string | null;
  /**
   * Titoli dei subtask dichiarati dal documento. Non partecipano alla decisione
   * di merge (la loro identità è il titolo esatto, non un externalId): `apply`
   * aggiunge i mancanti anche su un task `unchanged`, e non cancella mai. Interno.
   */
  subtasks?: string[];
  /**
   * Fotografia del documento già normalizzata (markdown convertito, ref
   * risolti): la stessa che ha prodotto la decisione. Serve a `apply` per
   * RIDECIDERE quando la create degrada in update per un import concorrente,
   * invece di costruire un update cieco che scavalcherebbe la policy di merge
   * (guardia CollabDoc, assegnatario umano). Interno.
   */
  incoming?: IncomingTaskState;
}

export interface NotePlanEntry {
  action: NoteActionKind;
  noteId: string | null;
  externalId: string;
  changed: string[];
  reason?: PlanReason;
  warnings: string[];
  createInput?: Record<string, unknown>;
  updateInput?: Record<string, unknown>;
  /** Contenuto nuovo non scritto perché la nota è aperta in collaborativo. Interno. */
  lockedContentHtml?: string | null;
  /**
   * Visibilità da applicare DOPO la create: le note nascono private
   * (`Note.isPublic` default false) e `createNoteSchema` non espone il campo,
   * quindi senza `setNoteVisibility` una nota importata non la vedrebbe
   * nessuno oltre al service account. Interno.
   */
  visibility?: { isPublic: boolean; allowedViewerIds: string[] };
  /** Cliente risolto della nota: destinatario dell'evento timeline. Interno. */
  clientId?: string | null;
}

/** Documento di origine, riportato nell'esito per rendere il piano leggibile da solo. */
export interface ImportSourceInfo {
  ref: string;
  title: string;
  revision: string | null;
  previousRef: string | null;
}

export interface ImportWorkspaceInfo {
  id: string;
  name: string;
  key: string | null;
}

/**
 * Task ancorato a questo documento ma assente dal payload: solo elencato, mai
 * archiviato in automatico — un documento riscritto male non deve poter
 * svuotare la board.
 */
export interface OrphanTask {
  key: string;
  code: string | null;
  title: string;
  status: TaskStatus;
}

export interface ImportPlan {
  mode: ImportMode;
  source: ImportSourceInfo;
  workspace: ImportWorkspaceInfo;
  note: NotePlanEntry | null;
  tasks: TaskPlanEntry[];
  orphans: OrphanTask[];
  /** Avvisi di livello documento (markdown degradato, zero match dopo una rinomina, …). */
  warnings: string[];
}

/** Conteggi per azione. Conta i soli task: l'esito della nota è in `note.action`. */
export interface ImportSummary {
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  rekeyed: number;
  adopted: number;
  orphaned: number;
}

/**
 * Voci "pubbliche": i payload pronti per i service (`createInput`,
 * `updateInput`) e l'HTML trattenuto sono dettagli interni del piano, non
 * parte del contratto di risposta. Toglierli con Omit invece di ridichiarare
 * le interfacce tiene le due forme allineate per costruzione.
 */
export type TaskOutcomeEntry = Omit<
  TaskPlanEntry,
  "createInput" | "updateInput" | "lockedDescriptionHtml" | "subtasks" | "incoming"
>;

export type NoteOutcomeEntry = Omit<
  NotePlanEntry,
  "createInput" | "updateInput" | "lockedContentHtml" | "visibility" | "clientId"
>;

export interface ImportOutcome {
  mode: ImportMode;
  source: ImportSourceInfo;
  workspace: ImportWorkspaceInfo;
  note: NoteOutcomeEntry | null;
  tasks: TaskOutcomeEntry[];
  orphans: OrphanTask[];
  warnings: string[];
  summary: ImportSummary;
}

/** I campi che restano dentro il piano e non compaiono mai in risposta. */
const TASK_INTERNAL_KEYS = [
  "createInput",
  "updateInput",
  "lockedDescriptionHtml",
  "subtasks",
  "incoming",
] as const;
const NOTE_INTERNAL_KEYS = [
  "createInput",
  "updateInput",
  "lockedContentHtml",
  "visibility",
  "clientId",
] as const;

/**
 * Toglie i campi interni per sottrazione, non ricostruendo l'oggetto: un campo
 * pubblico aggiunto domani a `TaskPlanEntry` esce dall'API senza toccare
 * niente, mentre un campo interno va aggiunto qui *e* nell'`Omit` (e il
 * typecheck lo pretende).
 */
function stripInternals<T extends object, K extends keyof T>(
  entry: T,
  keys: readonly K[],
): Omit<T, K> {
  const copy: Partial<T> = { ...entry };
  for (const key of keys) delete copy[key];
  return copy as Omit<T, K>;
}

/**
 * Proiezione piano → esito: spoglia i payload interni e calcola il summary.
 *
 * Vive qui, accanto alle due forme che collega, perché è la *definizione* di
 * cosa è pubblico (stesso precedente di audit.types.ts, che ospita le sue
 * mappe di etichette invece di spargerle nel service).
 */
export function toOutcome(plan: ImportPlan): ImportOutcome {
  const summary: ImportSummary = {
    created: 0,
    updated: 0,
    unchanged: 0,
    skipped: 0,
    rekeyed: 0,
    adopted: 0,
    orphaned: plan.orphans.length,
  };
  const tasks = plan.tasks.map<TaskOutcomeEntry>((entry) => {
    switch (entry.action) {
      case "create":
        summary.created += 1;
        break;
      case "update":
        summary.updated += 1;
        break;
      case "unchanged":
        summary.unchanged += 1;
        break;
      case "skipped":
        summary.skipped += 1;
        break;
      case "rekey":
        summary.rekeyed += 1;
        break;
      case "adopt":
        summary.adopted += 1;
        break;
    }
    return stripInternals(entry, TASK_INTERNAL_KEYS);
  });

  const note: NoteOutcomeEntry | null = plan.note
    ? stripInternals(plan.note, NOTE_INTERNAL_KEYS)
    : null;

  return {
    mode: plan.mode,
    source: plan.source,
    workspace: plan.workspace,
    note,
    tasks,
    orphans: plan.orphans,
    warnings: plan.warnings,
    summary,
  };
}
