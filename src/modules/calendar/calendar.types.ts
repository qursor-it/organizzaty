import type { z } from "zod";
import type { ParticipantStatus } from "@/generated/prisma/client";
import type {
  createEventSchema,
  listEventsQuerySchema,
  updateEventSchema,
} from "./calendar.schema";

export type CreateEventInput = z.infer<typeof createEventSchema>;
export type UpdateEventInput = z.infer<typeof updateEventSchema>;
export type ListEventsQuery = z.infer<typeof listEventsQuerySchema>;

export interface ParticipantData {
  id: string;
  userId: string;
  status: ParticipantStatus;
}

export interface CalendarEventData {
  id: string;
  title: string;
  description: string | null;
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  clientId: string | null;
  leadId: string | null;
  projectId: string | null;
  externalGuestEmails: string[];
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface CalendarEventWithParticipants extends CalendarEventData {
  participants: ParticipantData[];
}

export interface PaginatedEvents {
  items: CalendarEventWithParticipants[];
  total: number;
  page: number;
  pageSize: number;
}
