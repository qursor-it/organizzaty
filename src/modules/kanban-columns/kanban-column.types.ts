import type { TaskStatus } from "@/generated/prisma/client";

export interface KanbanColumnData {
  id: string;
  workspaceId: string;
  name: string;
  sortOrder: number;
  /** Stato mappato dalla colonna, sincronizzato su Task.status. */
  status: TaskStatus;
  /** Derivato: la colonna è "di completamento" (status = done). */
  isCompletion: boolean;
}
