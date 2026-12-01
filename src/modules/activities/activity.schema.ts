import { z } from "zod";
import { RECURRENCE_RE } from "./activity.recurrence";

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

/** Id di collegamento opzionale: "" o null = nessun collegamento. */
const optRef = z.preprocess(blankToNull, z.string().trim().min(1).max(100).nullable().optional());

const dueDate = z.preprocess(
  blankToNull,
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data non valida").nullable().optional(),
);
const dueTime = z.preprocess(
  blankToNull,
  z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Orario non valido").nullable().optional(),
);

export const activityPrioritySchema = z.enum(["urgent", "high", "medium", "low"]);

const fields = {
  title: z.string().trim().min(1, "Titolo richiesto").max(500),
  notes: z.preprocess(blankToNull, z.string().trim().max(5000).nullable().optional()),
  /** Giorno "YYYY-MM-DD" in Europe/Rome; null = Posta in arrivo. */
  dueDate,
  /** "HH:mm" in Europe/Rome; null = tutto il giorno. */
  dueTime,
  /** "day:N", "week:N", "month:N", "year:N" o "weekdays"; richiede una data. */
  recurrence: z.preprocess(blankToNull, z.string().regex(RECURRENCE_RE, "Ricorrenza non valida").nullable().optional()),
  /** Promemoria, ora di parete Europe/Rome "YYYY-MM-DDTHH:mm"; null = nessuno. */
  reminderAt: z.preprocess(
    blankToNull,
    z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Promemoria non valido").nullable().optional(),
  ),
  /** Codice (`HUB-12`) o id del task da collegare. */
  taskRef: optRef,
  clientId: optRef,
  leadId: optRef,
  projectId: optRef,
};

const timeNeedsDate = (d: { dueDate?: string | null; dueTime?: string | null }) => !d.dueTime || !!d.dueDate;
const timeNeedsDateIssue = { message: "Un orario richiede una data", path: ["dueTime"] };

export const createActivitySchema = z
  .object({ ...fields, priority: activityPrioritySchema.default("low") })
  .refine(timeNeedsDate, timeNeedsDateIssue)
  .refine((d) => !d.recurrence || !!d.dueDate, { message: "Una ricorrenza richiede una data", path: ["recurrence"] });

export const updateActivitySchema = z
  .object({
    ...fields,
    title: fields.title.optional(),
    priority: activityPrioritySchema.optional(),
    completed: z.boolean().optional(),
  })
  .refine(timeNeedsDate, timeNeedsDateIssue);

export const reorderActivitiesSchema = z.object({
  ids: z.array(z.string().min(1).max(100)).min(1).max(500),
});

export const activityViewSchema = z.enum(["today", "upcoming", "inbox", "completed"]);
