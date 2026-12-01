import { z } from "zod";
import { FixedCostFrequency } from "@/generated/prisma/client";
import { paginationSchema } from "@/lib/validation";

const optStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().max(2000).optional(),
);
const optDate = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.date().optional(),
);
const nullableStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().max(2000).nullable().optional(),
);

export const createRecurringIncomeSchema = z
  .object({
    name: z.string().trim().min(1, "Nome richiesto").max(200),
    description: optStr,
    amount: z.coerce.number().positive("L'importo deve essere maggiore di zero"),
    frequency: z.nativeEnum(FixedCostFrequency),
    startDate: optDate,
    endDate: optDate,
    sourceName: optStr,
    projectId: optStr,
    clientId: optStr,
    notes: optStr,
  })
  .refine((d) => !d.startDate || !d.endDate || d.endDate >= d.startDate, {
    message: "La data di fine deve essere successiva o uguale all'inizio",
    path: ["endDate"],
  });

export const updateRecurringIncomeSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    description: nullableStr,
    amount: z.coerce.number().positive().optional(),
    frequency: z.nativeEnum(FixedCostFrequency).optional(),
    startDate: optDate,
    endDate: optDate,
    sourceName: nullableStr,
    projectId: nullableStr,
    clientId: nullableStr,
    isActive: z.coerce.boolean().optional(),
    notes: nullableStr,
  })
  .refine((d) => !d.startDate || !d.endDate || d.endDate >= d.startDate, {
    message: "La data di fine deve essere successiva o uguale all'inizio",
    path: ["endDate"],
  });

export const listRecurringIncomesQuerySchema = paginationSchema.extend({
  frequency: z.nativeEnum(FixedCostFrequency).optional(),
  activeOnly: z.coerce.boolean().optional(),
  clientId: optStr,
});
