import { z } from "zod";
import { ExpenseStatus } from "@/generated/prisma/client";
import { paginationSchema } from "@/lib/validation";

const optStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().max(2000).optional(),
);
const optDate = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.date().optional(),
);

export const createCategorySchema = z.object({
  name: z.string().trim().min(1, "Nome richiesto").max(120),
  color: optStr,
  isActive: z.coerce.boolean().default(true),
});

export const updateCategorySchema = createCategorySchema.partial();

export const createExpenseSchema = z.object({
  description: z.string().trim().min(1, "Descrizione richiesta").max(300),
  categoryId: optStr,
  amount: z.coerce.number().positive("L'importo deve essere maggiore di zero"),
  status: z.nativeEnum(ExpenseStatus).default(ExpenseStatus.draft),
  expenseDate: optDate,
  paidFromAccountId: optStr,
  projectId: optStr,
  clientId: optStr,
  supplierName: optStr,
  notes: optStr,
});

export const updateExpenseSchema = createExpenseSchema.partial();

export const changeExpenseStatusSchema = z.object({
  status: z.nativeEnum(ExpenseStatus),
  paidFromAccountId: optStr,
});

export const listExpensesQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(ExpenseStatus).optional(),
  categoryId: optStr,
  projectId: optStr,
});
