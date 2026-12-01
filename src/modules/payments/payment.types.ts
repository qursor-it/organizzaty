import type { z } from "zod";
import type { PaymentMethod, PaymentStatus } from "@/generated/prisma/client";
import type {
  createPaymentSchema,
  listPaymentsQuerySchema,
} from "./payment.schema";

export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuerySchema>;

export interface PaymentData {
  id: string;
  clientId: string;
  invoiceId: string | null;
  projectId: string | null;
  amount: number;
  currency: string;
  method: PaymentMethod;
  status: PaymentStatus;
  paymentDate: Date | null;
  expectedDate: Date | null;
  notes: string | null;
  moneyMovementId: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  /** Popolati solo dalle query di elenco (join applicativo). */
  clientName?: string | null;
  receivedAccountName?: string | null;
}

export interface PaginatedPayments {
  items: PaymentData[];
  total: number;
  page: number;
  pageSize: number;
}
