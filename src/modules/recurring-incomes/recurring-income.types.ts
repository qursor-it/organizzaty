import type { z } from "zod";
import type { FixedCostFrequency } from "@/generated/prisma/client";
import type {
  createRecurringIncomeSchema,
  listRecurringIncomesQuerySchema,
} from "./recurring-income.schema";

export type CreateRecurringIncomeInput = z.infer<typeof createRecurringIncomeSchema>;
export type ListRecurringIncomesQuery = z.infer<typeof listRecurringIncomesQuerySchema>;

export interface RecurringIncomeData {
  id: string;
  name: string;
  description: string | null;
  amount: number;
  currency: string;
  frequency: FixedCostFrequency;
  startDate: Date | null;
  endDate: Date | null;
  sourceName: string | null;
  projectId: string | null;
  clientId: string | null;
  isActive: boolean;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface PaginatedRecurringIncomes {
  items: RecurringIncomeData[];
  total: number;
  page: number;
  pageSize: number;
}
