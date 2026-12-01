import { z } from "zod";

const optionalTrimmed = z
  .string()
  .trim()
  .max(2000)
  .optional()
  .transform((v) => (v && v.length > 0 ? v : undefined));

const optionalId = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().min(1).optional(),
);

export const communicationKindSchema = z.enum(["email", "call", "meeting"]);
export const communicationDirectionSchema = z.enum([
  "inbound",
  "outbound",
  "internal",
]);

export const createCommunicationSchema = z
  .object({
    clientId: optionalId,
    leadId: optionalId,
    contactId: optionalTrimmed,
    kind: communicationKindSchema,
    direction: communicationDirectionSchema.default("internal"),
    subject: z.string().trim().max(500).optional().transform((v) =>
      v && v.length > 0 ? v : undefined,
    ),
    body: z.string().trim().min(1, "Il contenuto è obbligatorio").max(50000),
    occurredAt: z.coerce.date().optional(),
    fromAddress: optionalTrimmed,
    toAddresses: optionalTrimmed,
    durationMinutes: z.coerce.number().int().positive().max(100000).optional(),
    externalId: optionalTrimmed,
  })
  .refine((d) => !!d.clientId !== !!d.leadId, {
    message: "Serve un cliente o un lead (non entrambi)",
    path: ["clientId"],
  });

/**
 * Modifica di una comunicazione esistente. Rispecchia l'insieme modificabile
 * di `createCommunicationSchema` ma tutti i campi sono opzionali (un form di
 * modifica invia solo ciò che l'utente ha effettivamente cambiato).
 *
 * `body` è qui solo per completezza di schema/tipo: in pratica il form di
 * modifica non lo invia mai, perché è un documento collaborativo (vedi
 * `communication.service.ts::updateCommunication` e
 * `src/lib/collab/registry.ts` — "communication.body").
 */
export const updateCommunicationSchema = z.object({
  kind: communicationKindSchema.optional(),
  direction: communicationDirectionSchema.optional(),
  subject: z.string().trim().max(500).optional().transform((v) =>
    v && v.length > 0 ? v : undefined,
  ),
  body: z.string().trim().min(1, "Il contenuto è obbligatorio").max(50000).optional(),
  occurredAt: z.coerce.date().optional(),
  fromAddress: optionalTrimmed,
  toAddresses: optionalTrimmed,
  durationMinutes: z.coerce.number().int().positive().max(100000).optional(),
});

export const listCommunicationsSchema = z
  .object({
    clientId: optionalId,
    leadId: optionalId,
    /** Massimo numero di comunicazioni; assente = tutte (come la UI). */
    limit: z.coerce.number().int().positive().max(50).optional(),
  })
  .refine((d) => !!d.clientId !== !!d.leadId, {
    message: "Serve un cliente o un lead (non entrambi)",
    path: ["clientId"],
  });

export const searchCommunicationsSchema = z.object({
  q: z.string().trim().min(2, "Inserisci almeno 2 caratteri"),
  clientId: z.string().min(1).optional(),
  limit: z.coerce.number().int().positive().max(50).default(20),
});

/**
 * Filtri per "clienti da ricontattare": giorni minimi di silenzio e tetto
 * righe. `coerce` perché l'input può arrivare da query string o da un tool.
 */
export const recontactQuerySchema = z.object({
  days: z.coerce.number().int().min(0).max(3650).default(30),
  limit: z.coerce.number().int().positive().max(100).default(20),
});
