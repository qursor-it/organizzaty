import { hasModuleAccess, requirePermission, type AuthUser, type ModuleKey } from "@/lib/permissions";
import { canReadClients } from "@/modules/clients/client.permissions";
import * as noteRepo from "@/modules/notes/note.repository";
import { canAccessTask } from "@/modules/tasks/task.permissions";
import * as taskRepo from "@/modules/tasks/task.repository";
import * as timelineRepo from "./timeline.repository";
import {
  type RecordTimelineInput,
  type TimelineEventData,
  type TimelineType,
} from "./timeline.types";

/**
 * Tipi esclusi dalla timeline per chi non ha lettura sul modulo che li origina
 * (anche quando il modulo è spento per l'azienda).
 */
const TIMELINE_TYPE_MODULES: [TimelineType[], ModuleKey][] = [
  // I preventivi portano il totale nella descrizione dell'evento: vanno
  // nascosti a chi ha lettura sui clienti ma non sui preventivi.
  [["quote_created", "quote_status_changed", "quote_version_created"], "quotes"],
  [["invoice_created", "invoice_status_changed"], "invoices"],
  [["payment_received", "payment_status_changed"], "payments"],
  [["money_movement_created"], "money"],
  // Oggetto ed estratto del corpo di ogni comunicazione legata al cliente (email, chiamate, riunioni).
  [["communication_logged"], "communications"],
  [["note_created", "knowledge_created"], "notes"],
  [["calendar_event_created"], "calendar"],
  [["lead_converted"], "leads"],
];

/**
 * Eventi che copiano titolo ed estratto del contenuto di una NOTA (qualunque
 * sezione: board Note o Knowledge Base). Le voci KB nascono pubbliche, ma
 * possono essere rese private come qualsiasi nota: stessa privacy, stesso
 * filtro — l'elenco vive qui perché è l'unico punto che deve restare in pari.
 */
const NOTE_TIMELINE_TYPES: readonly string[] = ["note_created", "knowledge_created"];

/** Un evento che espone il contenuto di una nota (e va quindi filtrato per visibilità). */
function isNoteEvent(event: TimelineEventData): boolean {
  return NOTE_TIMELINE_TYPES.includes(event.type) && event.entityType === "Note";
}

/** Un evento che copia il titolo di un task (va filtrato come il task stesso). */
function isTaskEvent(event: TimelineEventData): boolean {
  return event.entityType === "Task";
}

/**
 * Registra un evento timeline (best-effort): non deve mai far fallire
 * l'operazione principale. Chiamato dai service quando avvengono operazioni
 * rilevanti su un cliente.
 */
export async function recordTimelineEvent(
  input: RecordTimelineInput,
): Promise<void> {
  try {
    await timelineRepo.insert(input);
  } catch (error) {
    console.error("[timeline] scrittura evento fallita:", error);
  }
}

/** Entità economiche con una propria storia nella pagina di dettaglio. */
const DOCUMENT_ENTITY_MODULES = {
  Quote: "quotes",
  Invoice: "invoices",
  Payment: "payments",
} as const;

export type TimelineDocumentRef = {
  entityType: keyof typeof DOCUMENT_ENTITY_MODULES;
  entityId: string;
};

/**
 * Storia di uno o più documenti (un preventivo e le sue fatture, una fattura e
 * i suoi incassi), per la card «Attività» delle pagine di dettaglio. Ogni
 * riferimento passa solo con la lettura del modulo che lo origina, come nella
 * timeline del cliente: chi legge le fatture ma non gli incassi non vede gli
 * importi incassati.
 */
export async function getDocumentTimeline(
  actor: AuthUser,
  refs: TimelineDocumentRef[],
): Promise<TimelineEventData[]> {
  const allowed = refs.filter((r) =>
    hasModuleAccess(actor, DOCUMENT_ENTITY_MODULES[r.entityType], "read"),
  );
  return timelineRepo.listForEntities(allowed);
}

/** Timeline di un cliente; gli eventi economici sono filtrati per modulo di provenienza. */
export async function getClientTimeline(
  actor: AuthUser,
  clientId: string,
): Promise<TimelineEventData[]> {
  requirePermission(canReadClients(actor), "Non hai accesso ai clienti");
  const excluded = TIMELINE_TYPE_MODULES.filter(
    ([, module]) => !hasModuleAccess(actor, module, "read"),
  ).flatMap(([types]) => types);
  const events = await timelineRepo.listForClient(clientId, excluded);

  // Gli eventi di nota (note_created / knowledge_created) copiano titolo +
  // estratto del contenuto: vanno nascosti se la nota referenziata non è
  // visibile all'attore (privacy vera), altrimenti trapelerebbero il contenuto
  // di una nota privata altrui. Lo stesso vale per gli eventi di task, che
  // portano il titolo: un task privato altrui (o un task che non si trova piu')
  // non compare, con la stessa regola di canAccessTask.
  const noteEventIds = events.filter(isNoteEvent).map((e) => e.entityId);
  const taskEventIds = events.filter(isTaskEvent).map((e) => e.entityId);
  if (noteEventIds.length === 0 && taskEventIds.length === 0) return events;
  const visibleNoteIds = noteEventIds.length > 0 ? await noteRepo.visibleIds(actor.id, noteEventIds) : new Set<string>();
  const tasks = taskEventIds.length > 0 ? await taskRepo.accessInfoByIds(taskEventIds) : new Map();
  return events.filter((e) => {
    if (isNoteEvent(e)) return visibleNoteIds.has(e.entityId);
    if (isTaskEvent(e)) {
      const task = tasks.get(e.entityId);
      return task !== undefined && canAccessTask(actor, task);
    }
    return true;
  });
}
