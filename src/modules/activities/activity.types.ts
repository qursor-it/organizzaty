import type { z } from "zod";
import type { ParticipantStatus, TaskPriority, TaskStatus } from "@/generated/prisma/client";
import type {
  activityViewSchema,
  createActivitySchema,
  updateActivitySchema,
} from "./activity.schema";

export type CreateActivityInput = z.infer<typeof createActivitySchema>;
export type UpdateActivityInput = z.infer<typeof updateActivitySchema>;
export type ActivityView = z.infer<typeof activityViewSchema>;

/** Riga di `Activity` come la restituisce il repository. */
export interface ActivityRecord {
  id: string;
  ownerId: string;
  title: string;
  notes: string | null;
  dueAt: Date | null;
  allDay: boolean;
  priority: TaskPriority;
  sortOrder: number;
  completedAt: Date | null;
  recurrence: string | null;
  reminderAt: Date | null;
  reminderSentAt: Date | null;
  taskId: string | null;
  clientId: string | null;
  leadId: string | null;
  projectId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface LinkedTask {
  id: string;
  code: string;
  title: string;
  status: TaskStatus;
  /** Cancellato o archiviato: la UI lo mostra in grigio. */
  gone: boolean;
}

/** Attività pronta per la UI: giorno e ora in Europe/Rome, collegamenti risolti. */
export interface ActivityItem extends ActivityRecord {
  /** "YYYY-MM-DD" in Europe/Rome, null se senza data. */
  dayKey: string | null;
  /** "HH:mm" in Europe/Rome, null se tutto il giorno o senza data. */
  time: string | null;
  task: LinkedTask | null;
  clientName: string | null;
  leadName: string | null;
  projectName: string | null;
}

/** Evento del calendario mostrato tra le attività (sola lettura). */
export interface AgendaEvent {
  id: string;
  title: string;
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  /** La mia risposta; null se sono solo il creatore, non un partecipante. */
  myStatus: ParticipantStatus | null;
  participantCount: number;
}

export interface AgendaDay {
  key: string;
  activities: ActivityItem[];
  events: AgendaEvent[];
}

export interface ActivityPage {
  view: ActivityView;
  todayKey: string;
  /** Solo nella vista Oggi: aperte con giorno precedente a oggi. */
  overdue: ActivityItem[];
  /** Oggi: un giorno; Prossimi 7 giorni: sette giorni da oggi. Vuoto altrove. */
  days: AgendaDay[];
  /** Posta in arrivo e Completate. */
  items: ActivityItem[];
  counts: { today: number; inbox: number };
}
