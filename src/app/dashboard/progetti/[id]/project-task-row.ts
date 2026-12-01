import type { ProjectTaskItem } from "@/modules/tasks/task.types";

/**
 * Riga della card Task, serializzata per il client (date in ISO). Modulo
 * neutro, non "use client": la pagina (server) la costruisce e la card
 * (client) la usa — una funzione esportata da un modulo client non è
 * chiamabile lato server.
 */
export interface ProjectTaskRow {
  id: string;
  code: string | null;
  title: string;
  status: string;
  priority: string;
  assignedToId: string | null;
  isPrivate: boolean;
  dueDate: string | null;
  actualHours: number;
  subtasksDone: number;
  subtasksTotal: number;
}

export function toProjectTaskRow(t: ProjectTaskItem): ProjectTaskRow {
  return {
    id: t.id,
    code: t.code,
    title: t.title,
    status: t.status,
    priority: t.priority,
    assignedToId: t.assignedToId,
    isPrivate: t.isPrivate,
    dueDate: t.dueDate ? new Date(t.dueDate).toISOString() : null,
    actualHours: t.actualHours,
    subtasksDone: t.subtasksDone,
    subtasksTotal: t.subtasksTotal,
  };
}
