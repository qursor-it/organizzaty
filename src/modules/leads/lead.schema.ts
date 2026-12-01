import { z } from "zod";
import { LeadStatus } from "@/generated/prisma/client";
import { paginationSchema } from "@/lib/validation";

const optStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().max(2000).optional(),
);
const optEmail = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().email().optional(),
);
const optNum = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.number().min(0).optional(),
);
const optDate = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.date().optional(),
);

// Contatto opzionale creato insieme al lead (0 o più, non obbligatorio).
export const leadContactRowSchema = z.object({
  firstName: z.string().trim().min(1, "Nome contatto richiesto").max(120),
  lastName: optStr,
  role: optStr,
  email: optEmail,
  phone: optStr,
  isPrimary: z.boolean().optional().default(false),
});

export const createLeadSchema = z.object({
  // Non più raccolto in creazione: se assente si usa companyName (vedi lead.service.ts).
  name: optStr,
  companyName: z.string().trim().min(1, "Azienda richiesta").max(200),
  email: optEmail,
  phone: optStr,
  source: optStr,
  status: z.nativeEnum(LeadStatus).default(LeadStatus.new),
  estimatedValue: optNum,
  notes: optStr,
  contacts: z.array(leadContactRowSchema).optional(),
});

/**
 * Invio di un form contatti da un sito esterno (POST /api/v1/leads/intake).
 * Generico: i campi noti diventano lead + contatto, tutto il resto va in
 * `fields` e finisce nelle note.
 */
export const leadIntakeSchema = z
  .object({
    name: z.string().trim().min(1, "Nome richiesto").max(120),
    email: optEmail,
    phone: optStr.pipe(z.string().max(50).optional()),
    company: optStr.pipe(z.string().max(200).optional()),
    // Più largo delle note (2000): il service tronca invece di rifiutare un messaggio lungo.
    message: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      z.string().trim().max(10000).optional(),
    ),
    source: optStr.pipe(z.string().max(120).optional()),
    fields: z
      .record(z.string().max(100), z.union([z.string().max(2000), z.number(), z.boolean()]))
      .refine((f) => Object.keys(f).length <= 30, "Massimo 30 campi aggiuntivi")
      .optional(),
  })
  .refine((d) => d.email || d.phone, { message: "Serve almeno email o telefono", path: ["email"] });

export const updateLeadSchema = createLeadSchema
  .omit({ contacts: true })
  .partial()
  .extend({
    // Token di concorrenza ottimistica: se valorizzato, l'update fallisce con
    // ConflictError se il lead è stato modificato nel frattempo da altri.
    expectedUpdatedAt: optDate,
  });

export const changeLeadStatusSchema = z.object({
  status: z.nativeEnum(LeadStatus),
});

export const listLeadsQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(LeadStatus).optional(),
  search: optStr,
  sort: z.enum(["companyName", "estimatedValue"]).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
});
