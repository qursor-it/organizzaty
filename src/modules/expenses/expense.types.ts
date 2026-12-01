import type { z } from "zod";
import type { ExpenseStatus } from "@/generated/prisma/client";
import type {
  createCategorySchema,
  createExpenseSchema,
  listExpensesQuerySchema,
} from "./expense.schema";

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;
export type ListExpensesQuery = z.infer<typeof listExpensesQuerySchema>;

export interface ExpenseCategoryData {
  id: string;
  name: string;
  color: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ExpenseData {
  id: string;
  description: string;
  categoryId: string | null;
  amount: number;
  currency: string;
  status: ExpenseStatus;
  expenseDate: Date;
  paidFromAccountId: string | null;
  projectId: string | null;
  clientId: string | null;
  supplierName: string | null;
  incurredByUserId: string | null;
  notes: string | null;
  moneyMovementId: string | null;
  fixedCostId: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface PaginatedExpenses {
  items: ExpenseData[];
  total: number;
  page: number;
  pageSize: number;
}
