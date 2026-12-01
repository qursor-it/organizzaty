import { displayUserName } from "@/lib/user-name";
import type { TaskRowData } from "../_components/task-list-row";

interface TaskItem {
  id: string;
  code: string;
  title: string;
  status: TaskRowData["status"];
  priority: TaskRowData["priority"];
  ownerId: string | null;
  assignedToId: string | null;
  clientId: string | null;
  projectId: string | null;
}

/**
 * Righe della lista task. `userNames` viene da `resolveUserNames`: tutti i
 * membri dell'azienda, attivi o no. Assegnatario assente dalla mappa = non piu'
 * membro, quindi "Ex membro"; nessun assegnatario = null.
 */
export function mapTaskRows(
  items: TaskItem[],
  names: {
    userNames: Map<string, string>;
    clientName: Map<string, string>;
    projectName: Map<string, string>;
  },
): TaskRowData[] {
  return items.map((t) => ({
    id: t.id,
    code: t.code,
    title: t.title,
    status: t.status,
    priority: t.priority,
    isPrivate: t.ownerId != null,
    assignedToId: t.assignedToId,
    assigneeName: t.assignedToId ? displayUserName(names.userNames.get(t.assignedToId)) : null,
    clientName: t.clientId ? (names.clientName.get(t.clientId) ?? null) : null,
    projectName: t.projectId ? (names.projectName.get(t.projectId) ?? null) : null,
  }));
}
