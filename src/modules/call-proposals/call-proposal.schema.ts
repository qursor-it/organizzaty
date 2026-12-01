import { z } from "zod";
import { CallProposalStatus } from "@/generated/prisma/client";
import { paginationSchema } from "@/lib/validation";

const optStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().max(5000).optional(),
);

/** Tetto di orari candidati per proposta, creazione e aggiunte successive incluse. */
export const MAX_SLOTS = 5;

const slotSchema = z
  .object({
    startAt: z.coerce.date(),
    endAt: z.coerce.date(),
  })
  .refine((s) => s.startAt < s.endAt, {
    message: "L'inizio deve precedere la fine",
    path: ["endAt"],
  })
  // Un orario già finito non è proponibile: chi riceve il link non potrebbe
  // sceglierlo e l'organizzatore se ne accorgerebbe solo al momento di
  // confermare, con un evento a calendario già nel passato.
  .refine((s) => s.endAt.getTime() > Date.now(), {
    message: "L'orario è già passato",
    path: ["startAt"],
  });

const slotKey = (s: { startAt: Date; endAt: Date }) =>
  `${s.startAt.getTime()}-${s.endAt.getTime()}`;

/** Due righe identiche sono sempre un errore di compilazione, mai un'intenzione. */
const senzaDuplicati = (slots: { startAt: Date; endAt: Date }[]) =>
  new Set(slots.map(slotKey)).size === slots.length;

const DUPLICATI = { message: "Ci sono due orari candidati identici" } as const;

export const createProposalSchema = z.object({
  title: z.string().trim().min(1, "Titolo richiesto").max(300),
  description: optStr,
  clientId: optStr,
  invitedUserIds: z.array(z.string().min(1)).max(50).optional(),
  externalGuestEmails: z.array(z.string().trim().email()).optional(),
  shareExternally: z.coerce.boolean().default(false),
  // Un solo orario è una proposta legittima ("ti va bene giovedì alle 15?"):
  // il destinatario può comunque rispondere di no.
  slots: z
    .array(slotSchema)
    .min(1, "Serve almeno un orario candidato")
    .max(MAX_SLOTS, `Massimo ${MAX_SLOTS} orari candidati`)
    .refine(senzaDuplicati, DUPLICATI),
});

/** Orari aggiunti a una proposta già aperta (il tetto vale sul totale, lato service). */
export const addSlotsSchema = z.object({
  slots: z
    .array(slotSchema)
    .min(1, "Serve almeno un orario da aggiungere")
    .max(MAX_SLOTS, `Massimo ${MAX_SLOTS} orari candidati`)
    .refine(senzaDuplicati, DUPLICATI),
});

export const voteSchema = z.object({
  slotId: z.string().min(1),
  available: z.coerce.boolean(),
});

export const confirmSlotSchema = z.object({
  slotId: z.string().min(1),
});

/**
 * Sostituisce l'intero set di slot selezionati dal destinatario esterno.
 * Almeno uno: un invio a zero caselle cancellerebbe in silenzio la selezione
 * precedente (e anche un eventuale rifiuto), senza che il destinatario capisca
 * cosa è successo — per dire "nessuno va bene" c'è il pulsante apposta.
 */
export const selectSlotsSchema = z.object({
  slotIds: z
    .array(z.string().min(1))
    .min(1, "Seleziona almeno un orario, oppure usa «Nessuno di questi orari va bene»")
    .max(MAX_SLOTS),
});

/**
 * Filtri della lista proposte: cliente, stato e ricerca libera nel titolo.
 * Tutti opzionali (nessun filtro = tutte le proposte non cancellate).
 */
export const listProposalsQuerySchema = paginationSchema.extend({
  clientId: optStr,
  status: z.nativeEnum(CallProposalStatus).optional(),
  search: optStr,
});
