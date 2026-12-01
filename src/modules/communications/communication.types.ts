import type { z } from "zod";
import type {
  createCommunicationSchema,
  listCommunicationsSchema,
  recontactQuerySchema,
  searchCommunicationsSchema,
  updateCommunicationSchema,
} from "./communication.schema";

export type CommunicationKind = "email" | "call" | "meeting";
export type CommunicationDirection = "inbound" | "outbound" | "internal";

export type CreateCommunicationInput = z.infer<typeof createCommunicationSchema>;
export type UpdateCommunicationInput = z.infer<typeof updateCommunicationSchema>;
export type ListCommunicationsInput = z.infer<typeof listCommunicationsSchema>;
export type SearchCommunicationsInput = z.infer<
  typeof searchCommunicationsSchema
>;

export interface CommunicationData {
  id: string;
  clientId: string | null;
  leadId: string | null;
  contactId: string | null;
  kind: CommunicationKind;
  direction: CommunicationDirection;
  subject: string | null;
  body: string;
  occurredAt: Date;
  fromAddress: string | null;
  toAddresses: string | null;
  durationMinutes: number | null;
  createdById: string | null;
  createdByName: string | null;
  createdAt: Date;
}

export type RecontactQueryInput = z.infer<typeof recontactQuerySchema>;

/** Riga di "clienti da ricontattare" (vedi listClientsToRecontact). */
export interface RecontactClient {
  clientId: string;
  clientName: string;
  /** Ultima comunicazione registrata; null = mai contattato. */
  lastContactAt: Date | null;
  /** Giorni interi trascorsi dall'ultimo contatto; null = mai contattato. */
  daysSince: number | null;
}

/** Riga di "lead da ricontattare" (vedi listLeadsToRecontact). */
export interface RecontactLead {
  leadId: string;
  /** Nome della persona di riferimento (fallback: ragione sociale). */
  leadName: string;
  companyName: string | null;
  status: string;
  /** Ultima comunicazione registrata; null = mai contattato. */
  lastContactAt: Date | null;
  /** Giorni interi trascorsi dall'ultimo contatto; null = mai contattato. */
  daysSince: number | null;
}
