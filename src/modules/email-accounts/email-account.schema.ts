import { z } from "zod";

export const createEmailAccountSchema = z.object({
  label: z.string().trim().min(1, "Label obbligatoria").max(100),
  emailAddress: z.string().trim().email("Email non valida").max(254),
  password: z.string().min(1, "Password obbligatoria").max(500),
  imapHost: z.string().trim().min(1).max(253).default("imaps.aruba.it"),
  imapPort: z.coerce.number().int().min(1).max(65535).default(993),
  smtpHost: z.string().trim().min(1).max(253).default("smtps.aruba.it"),
  smtpPort: z.coerce.number().int().min(1).max(65535).default(465),
});

export const updateEmailAccountSchema = z.object({
  label: z.string().trim().min(1).max(100).optional(),
  password: z.string().min(1).max(500).optional(),
  imapHost: z.string().trim().min(1).max(253).optional(),
  imapPort: z.coerce.number().int().min(1).max(65535).optional(),
  smtpHost: z.string().trim().min(1).max(253).optional(),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
  syncEnabled: z.boolean().optional(),
});

export const sendEmailSchema = z.object({
  emailAccountId: z.string().min(1),
  to: z.string().trim().email("Destinatario non valido"),
  subject: z.string().trim().min(1, "Oggetto obbligatorio").max(500),
  // Stesso tetto di Communication.body: un'email inviata ma troppo lunga per
  // essere registrata sparirebbe dalla casella.
  body: z.string().trim().min(1, "Contenuto obbligatorio").max(50000),
  clientId: z.string().min(1).optional(),
  leadId: z.string().min(1).optional(),
});

const optionalId = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().min(1).max(64).optional(),
);

/**
 * Filtri della casella letti dall'URL. Un valore non valido (link vecchio,
 * parametro scritto a mano) si ignora invece di rompere la pagina.
 */
export const emailInboxQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .max(200)
    .optional()
    .catch(undefined)
    .transform((v) => (v ? v : undefined)),
  dir: z.enum(["in", "out"]).optional().catch(undefined),
  match: z.enum(["todo"]).optional().catch(undefined),
  account: optionalId.catch(undefined),
  page: z.coerce.number().int().min(1).max(10000).catch(1).default(1),
});

/** Collega l'email a un cliente o a un lead; nessuno dei due la scollega. */
export const linkEmailSchema = z
  .object({ clientId: optionalId, leadId: optionalId })
  .refine((d) => !(d.clientId && d.leadId), {
    message: "Scegli un cliente o un lead, non entrambi",
    path: ["clientId"],
  });

export const createLeadFromEmailSchema = z.object({
  companyName: z.string().trim().min(1, "Azienda richiesta").max(200),
  name: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((v) => (v ? v : undefined)),
});
