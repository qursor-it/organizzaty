import type { z } from "zod";
import type { FixedCostFrequency } from "@/generated/prisma/client";
import type {
  createFixedCostSchema,
  listFixedCostsQuerySchema,
} from "./fixed-cost.schema";

export type CreateFixedCostInput = z.infer<typeof createFixedCostSchema>;
export type ListFixedCostsQuery = z.infer<typeof listFixedCostsQuerySchema>;

export interface FixedCostData {
  id: string;
  name: string;
  description: string | null;
  amount: number;
  currency: string;
  frequency: FixedCostFrequency;
  startDate: Date | null;
  endDate: Date | null;
  categoryId: string | null;
  supplierName: string | null;
  projectId: string | null;
  clientId: string | null;
  isActive: boolean;
  autoCreateExpense: boolean;
  paidFromAccountId: string | null;
  lastGeneratedExpenseDate: Date | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface PaginatedFixedCosts {
  items: FixedCostData[];
  total: number;
  page: number;
  pageSize: number;
}
