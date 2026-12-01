/** Tipi di evento timeline (feature 12). Stringhe libere ma convenzionali. */
export type TimelineType =
  | "client_created"
  | "client_updated"
  | "client_status_changed"
  | "lead_converted"
  | "quote_created"
  | "quote_status_changed"
  | "quote_version_created"
  | "invoice_created"
  | "invoice_status_changed"
  | "payment_received"
  | "payment_status_changed"
  | "money_movement_created"
  | "note_created"
  /** Voce di Knowledge Base creata (Note con kind KNOWLEDGE legata a un cliente). */
  | "knowledge_created"
  | "task_completed"
  | "calendar_event_created"
  | "communication_logged"
  | string;

export interface RecordTimelineInput {
  entityType: string;
  entityId: string;
  clientId?: string | null;
  leadId?: string | null;
  projectId?: string | null;
  type: TimelineType;
  title: string;
  description?: string | null;
  metadata?: Record<string, unknown> | null;
  occurredAt?: Date;
  createdById?: string | null;
}

export interface TimelineEventData {
  id: string;
  entityType: string;
  entityId: string;
  clientId: string | null;
  type: string;
  title: string;
  description: string | null;
  occurredAt: Date;
  createdById: string | null;
  createdByName: string | null;
}
