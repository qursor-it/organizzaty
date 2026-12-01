import { z } from "zod";
import { InvoiceStatus } from "@/generated/prisma/client";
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
  z.coerce.number().optional(),
);
const optDate = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.date().optional(),
);
// z.coerce.boolean() tratterebbe la stringa "false" come true (qualsiasi
// stringa non vuota è truthy in JS): normalizziamo esplicitamente i valori
// che arrivano da form/checkbox prima della coercizione.
const boolFromForm = z.preprocess(
  (v) => v === true || v === "true" || v === "on",
  z.boolean(),
);

export const invoiceLineSchema = z.object({
  title: z.string().trim().min(1, "Titolo riga richiesto").max(300),
  description: optStr,
  quantity: z.coerce.number().positive("La quantità deve essere > 0"),
  unitPrice: z.coerce.number().min(0, "Prezzo non valido"),
  taxRate: z.coerce.number().min(0).max(100).default(0),
  discountAmount: z.coerce.number().min(0).default(0),
});

export const createInvoiceSchema = z.object({
  clientId: z.string().min(1, "Cliente richiesto"),
  projectId: optStr,
  issuedByUserId: optStrNullable,
  issueDate: optDate,
  dueDate: optDate,
  notes: optStr,
  discountAmount: z.coerce.number().min(0).default(0),
  taxRate: optNum,
  contributoPrevidenzialeRate: optNum,
  marcaDaBolloApplied: boolFromForm.default(false),
  marcaDaBolloAmount: optNum,
  lines: z.array(invoiceLineSchema).min(1, "Almeno una riga"),
});

export const updateInvoiceSchema = createInvoiceSchema.extend({
  // Token di concorrenza ottimistica: se valorizzato, l'update fallisce con
  // ConflictError se la fattura è stata modificata nel frattempo da altri.
  expectedUpdatedAt: optDate,
});

export const changeInvoiceStatusSchema = z.object({
  status: z.nativeEnum(InvoiceStatus),
});

export const listInvoicesQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(InvoiceStatus).optional(),
  clientId: optStr,
  /** Solo le fatture nate da questo preventivo (id da lista_preventivi). */
  quoteId: optStr,
  /** Solo le fatture collegate a questo progetto (card Economico del progetto). */
  projectId: optStr,
  search: optStr,
  sort: z.enum(["createdAt", "client"]).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
});
