import { z } from "zod";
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

export const createEventSchema = z
  .object({
    title: z.string().trim().min(1, "Titolo richiesto").max(300),
    description: optStr,
    startAt: z.coerce.date(),
    endAt: z.coerce.date(),
    allDay: z.coerce.boolean().default(false),
    clientId: optStr,
    leadId: optStr,
    projectId: optStr,
    participantIds: z.array(z.string().min(1)).optional(),
    externalGuestEmails: z.array(z.string().trim().email()).optional(),
  })
  .refine((d) => d.startAt < d.endAt, {
    message: "L'inizio deve precedere la fine",
    path: ["endAt"],
  });

export const updateEventSchema = z
  .object({
    title: z.string().trim().min(1).max(300).optional(),
    description: optStr,
    startAt: z.coerce.date().optional(),
    endAt: z.coerce.date().optional(),
    allDay: z.coerce.boolean().optional(),
    clientId: optStrNullable,
    leadId: optStr,
    projectId: optStr,
    participantIds: z.array(z.string().min(1)).optional(),
    externalGuestEmails: z.array(z.string().trim().email()).optional(),
  })
  .refine((d) => !d.startAt || !d.endAt || d.startAt < d.endAt, {
    message: "L'inizio deve precedere la fine",
    path: ["endAt"],
  });

export const listEventsQuerySchema = paginationSchema.extend({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  clientId: optStr,
  /** Solo gli eventi collegati a questo progetto (card «Prossime scadenze»). */
  projectId: optStr,
});
