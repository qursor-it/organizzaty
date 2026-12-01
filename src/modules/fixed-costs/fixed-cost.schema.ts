import { z } from "zod";
import { FixedCostFrequency } from "@/generated/prisma/client";
import { paginationSchema } from "@/lib/validation";

const optStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().max(2000).optional(),
);
const nullableStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().max(2000).nullable().optional(),
);
const optDate = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.date().optional(),
);
const nullableDate = z.preprocess(
  (v) => (v === "" || v === null ? null : v),
  z.coerce.date().nullable().optional(),
);

export const createFixedCostSchema = z
  .object({
    name: z.string().trim().min(1, "Nome richiesto").max(200),
    description: optStr,
    amount: z.coerce.number().positive("L'importo deve essere maggiore di zero"),
    frequency: z.nativeEnum(FixedCostFrequency),
    startDate: optDate,
    endDate: optDate,
    categoryId: optStr,
    supplierName: optStr,
    projectId: optStr,
    clientId: optStr,
    autoCreateExpense: z.coerce.boolean().default(false),
    paidFromAccountId: optStr,
    notes: optStr,
  })
  .refine((d) => !d.autoCreateExpense || Boolean(d.startDate), {
    message: "Data di inizio richiesta per generare spese automatiche",
    path: ["startDate"],
  })
  .refine((d) => !d.autoCreateExpense || Boolean(d.paidFromAccountId), {
    message: "Conto di pagamento richiesto per generare spese automatiche",
    path: ["paidFromAccountId"],
  })
  .refine((d) => !d.startDate || !d.endDate || d.endDate >= d.startDate, {
    message: "La data di fine deve essere successiva o uguale all'inizio",
    path: ["endDate"],
  });

export const updateFixedCostSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    description: nullableStr,
    amount: z.coerce.number().positive().optional(),
    frequency: z.nativeEnum(FixedCostFrequency).optional(),
    startDate: nullableDate,
    endDate: nullableDate,
    categoryId: nullableStr,
    supplierName: nullableStr,
    projectId: nullableStr,
    clientId: nullableStr,
    isActive: z.coerce.boolean().optional(),
    autoCreateExpense: z.coerce.boolean().optional(),
    paidFromAccountId: nullableStr,
    notes: nullableStr,
  })
  .refine((d) => !d.startDate || !d.endDate || d.endDate >= d.startDate, {
    message: "La data di fine deve essere successiva o uguale all'inizio",
    path: ["endDate"],
  });

export const listFixedCostsQuerySchema = paginationSchema.extend({
  categoryId: optStr,
  frequency: z.nativeEnum(FixedCostFrequency).optional(),
  activeOnly: z.coerce.boolean().optional(),
});
