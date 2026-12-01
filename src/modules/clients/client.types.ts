import type { z } from "zod";
import type { Client, ClientContact } from "@/generated/prisma/client";
import type {
  createClientSchema,
  createContactSchema,
  listClientsQuerySchema,
  updateClientSchema,
  updateContactSchema,
} from "./client.schema";

export type CreateClientInput = z.infer<typeof createClientSchema>;
export type UpdateClientInput = z.infer<typeof updateClientSchema>;
export type ListClientsQuery = z.infer<typeof listClientsQuerySchema>;
export type CreateContactInput = z.infer<typeof createContactSchema>;
export type UpdateContactInput = z.infer<typeof updateContactSchema>;

export type ClientRecord = Client;
export type ContactRecord = ClientContact;

export interface ClientWithContacts extends Client {
  contacts: ClientContact[];
}

/**
 * Logo del cliente già risolto: l'allegato esiste ancora (niente soft delete) e
 * l'URL è quello della route autenticata che lo serve inline.
 */
export interface ClientLogo {
  attachmentId: string;
  previewUrl: string;
}

export interface ClientListItem {
  id: string;
  name: string;
  primaryEmail: string | null;
  vatNumber: string | null;
  city: string | null;
  status: string;
}

export interface PaginatedClients {
  items: ClientListItem[];
  total: number;
  page: number;
  pageSize: number;
}
