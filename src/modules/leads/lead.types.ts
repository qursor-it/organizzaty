import type { z } from "zod";
import type { LeadStatus } from "@/generated/prisma/client";
import type {
  createLeadSchema,
  listLeadsQuerySchema,
  updateLeadSchema,
} from "./lead.schema";

export type CreateLeadInput = z.infer<typeof createLeadSchema>;
export type UpdateLeadInput = z.infer<typeof updateLeadSchema>;
export type ListLeadsQuery = z.infer<typeof listLeadsQuerySchema>;

/** Lead con estimatedValue mappato a number. */
export interface LeadData {
  id: string;
  name: string;
  companyName: string;
  email: string | null;
  phone: string | null;
  source: string | null;
  status: LeadStatus;
  estimatedValue: number | null;
  currency: string;
  notes: string | null;
  convertedClientId: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface LeadListItem {
  id: string;
  companyName: string;
  email: string | null;
  estimatedValue: number | null;
  status: LeadStatus;
  convertedClientId: string | null;
  createdAt: Date;
}

export interface PaginatedLeads {
  items: LeadListItem[];
  total: number;
  page: number;
  pageSize: number;
}
