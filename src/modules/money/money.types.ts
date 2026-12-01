import type { z } from "zod";
import type { MoneyAccountType } from "@/generated/prisma/client";
import type {
  createAccountSchema,
  createMovementSchema,
  listMovementsQuerySchema,
} from "./money.schema";

export type CreateAccountInput = z.infer<typeof createAccountSchema>;
export type CreateMovementInput = z.infer<typeof createMovementSchema>;
export type ListMovementsQuery = z.infer<typeof listMovementsQuerySchema>;

export interface MoneyAccountData {
  id: string;
  name: string;
  type: MoneyAccountType;
  currency: string;
  initialBalance: number;
  isActive: boolean;
  notes: string | null;
  /** Proprietario del conto (conto personale); null = conto aziendale. */
  ownerUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface MoneyAccountWithBalance extends MoneyAccountData {
  balance: number;
}

export interface MoneyMovementData {
  id: string;
  fromAccountId: string | null;
  toAccountId: string | null;
  clientId: string | null;
  projectId: string | null;
  invoiceId: string | null;
  paymentId: string | null;
  expenseId: string | null;
  /** FK libera → PersonalInvoice: valorizzata sui movimenti di incasso/storno generati dalla finanza personale. */
  personalInvoiceId: string | null;
  amount: number;
  currency: string;
  movementDate: Date;
  reason: string | null;
  notes: string | null;
  createdById: string | null;
  createdAt: Date;
  deletedAt: Date | null;
}

/** Riferimento minimo a una fattura, per i link dell'elenco movimenti. */
export interface MovementInvoiceRef {
  id: string;
  number: string;
}

export interface MoneyMovementListItem {
  id: string;
  fromAccountId: string | null;
  toAccountId: string | null;
  amount: number;
  movementDate: Date;
  reason: string | null;
  paymentId: string | null;
  expenseId: string | null;
  invoiceId: string | null;
  clientId: string | null;
  /** Fattura collegata al movimento, diretta o tramite il pagamento. */
  invoice: MovementInvoiceRef | null;
  /**
   * Nome del cliente controparte: quello della fattura risolta, altrimenti
   * quello del movimento o del pagamento. Null se non risalibile.
   */
  clientName: string | null;
}

export interface PaginatedMovements {
  items: MoneyMovementListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface MovementsTotals {
  income: number;
  expense: number;
}

/** Dati per un movimento generato automaticamente (pagamenti/spese). */
export interface AutoMovementInput {
  fromAccountId?: string | null;
  toAccountId?: string | null;
  amount: number;
  movementDate?: Date;
  reason?: string;
  clientId?: string | null;
  projectId?: string | null;
  invoiceId?: string | null;
  paymentId?: string | null;
  expenseId?: string | null;
  personalInvoiceId?: string | null;
}
