import type { z } from "zod";
import type { InvoiceStatus } from "@/generated/prisma/client";
import type {
  createInvoiceSchema,
  listInvoicesQuerySchema,
} from "./invoice.schema";

export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;
export type ListInvoicesQuery = z.infer<typeof listInvoicesQuerySchema>;

export interface InvoiceLineData {
  id: string;
  position: number;
  title: string;
  description: string | null;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  discountAmount: number;
  lineTotal: number;
}

export interface InvoiceData {
  id: string;
  clientId: string;
  projectId: string | null;
  quoteId: string | null;
  issuedByUserId: string;
  numberingScope: string;
  number: string;
  status: InvoiceStatus;
  issueDate: Date | null;
  dueDate: Date | null;
  currency: string;
  subtotalAmount: number;
  discountAmount: number;
  issuerTaxRegime: string;
  contributoPrevidenzialeRate: number;
  contributoPrevidenzialeAmount: number;
  taxRate: number;
  taxAmount: number;
  marcaDaBolloApplied: boolean;
  marcaDaBolloAmount: number;
  totalAmount: number;
  paidAmount: number;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface InvoiceWithLines extends InvoiceData {
  lines: InvoiceLineData[];
}

export interface InvoiceListItem {
  id: string;
  number: string;
  clientId: string;
  totalAmount: number;
  paidAmount: number;
  dueDate: Date | null;
  status: InvoiceStatus;
  currency: string;
}

export interface PaginatedInvoices {
  items: InvoiceListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ComputedInvoice {
  subtotalAmount: number;
  discountAmount: number;
  issuerTaxRegime: string;
  contributoPrevidenzialeRate: number;
  contributoPrevidenzialeAmount: number;
  taxRate: number;
  taxAmount: number;
  marcaDaBolloApplied: boolean;
  marcaDaBolloAmount: number;
  totalAmount: number;
  issuedByUserId: string;
  lines: {
    position: number;
    title: string;
    description: string | null;
    quantity: number;
    unitPrice: number;
    taxRate: number;
    discountAmount: number;
    lineTotal: number;
  }[];
}
