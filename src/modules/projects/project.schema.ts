import { z } from "zod";
import { ProjectStatus } from "@/generated/prisma/client";
import { paginationSchema } from "@/lib/validation";

const optStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().max(5000).optional(),
);
// Per i campi FK opzionali "azzerabili" da UI (select con opzione vuota): ""
// deve significare "azzera" (null), non "non toccare" (undefined).
const optStrNullable = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().max(5000).nullable().optional(),
);
const optNum = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.number().min(0).optional(),
);
const optDate = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.date().optional(),
);

export const createProjectSchema = z.object({
  clientId: z.string().min(1, "Cliente richiesto"),
  name: z.string().trim().min(1, "Nome richiesto").max(200),
  description: optStr,
  status: z.nativeEnum(ProjectStatus).default(ProjectStatus.draft),
  startDate: optDate,
  endDate: optDate,
  estimatedHours: optNum,
  billedHours: optNum,
  budgetAmount: optNum,
  // Preventivo di riferimento: dalla card Dettagli si può anche togliere.
  quoteId: optStrNullable,
  managerId: optStrNullable,
});

// actualHours è read-only (calcolato): non è modificabile dall'input.
export const updateProjectSchema = createProjectSchema.partial();

export const listProjectsQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(ProjectStatus).optional(),
  clientId: optStr,
  search: optStr,
  sort: z.enum(["name", "client", "status"]).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
});
