import { z } from "zod";
import { QuoteStatus } from "@/generated/prisma/client";
import { paginationSchema } from "@/lib/validation";
import { CUSTOM_SECTION_KEY, MAX_QUOTE_SECTIONS } from "@/lib/quote-doc/view-model";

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

/**
 * Campo rich-text del documento (HTML prodotto dall'editor): tetto molto più
 * alto di `optStr` (5000), che resta la misura giusta per i campi di testo
 * breve. Un'introduzione o la descrizione di una fase sono interi blocchi di
 * markup, non una riga di note.
 */
const optHtml = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().max(100_000).optional(),
);

// Varianti "azzerabili" per l'aggiornamento parziale del documento: l'editor
// manda sempre lo stato completo, quindi un campo svuotato ("") deve
// significare "azzera sul DB" (null), non "non toccare" — altrimenti il
// valore cancellato ricomparirebbe al ricaricamento. `undefined` (campo non
// inviato) resta "non toccare".
const optHtmlNullable = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().max(100_000).nullable().optional(),
);
const optDateNullable = z.preprocess(
  (v) => (v === "" || v === null ? null : v === undefined ? undefined : v),
  z.coerce.date().nullable().optional(),
);

export const quoteLineSchema = z.object({
  // Id della riga esistente: presente = aggiorna quella riga (diff-sync del
  // repository), assente = riga nuova da creare. I form classici non lo
  // mandano, quindi resta opzionale.
  id: z.string().optional(),
  title: z.string().trim().min(1, "Titolo riga richiesto").max(5000),
  description: optStr,
  subtitle: optStr,
  deliverable: optStr,
  // Giornate stimate: solo presentazione, non entrano mai nei totali.
  effortDays: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : v),
    z.coerce.number().min(0).max(9999.99).optional(),
  ),
  descriptionHtml: optHtml,
  quantity: z.coerce.number().positive("La quantità deve essere > 0"),
  unitPrice: z.coerce.number().min(0, "Prezzo non valido"),
  taxRate: z.coerce.number().min(0).max(100).default(0),
  discountAmount: z.coerce.number().min(0).default(0),
});

/** Voce della timeline di progetto: etichetta della fase + periodo. */
export const timelineItemSchema = z.object({
  label: z.string().trim().min(1, "Etichetta richiesta").max(200),
  period: z.string().trim().min(1, "Periodo richiesto").max(100),
});

/** Sezioni standard del documento: l'elenco è chiuso, il contenuto no. */
export const sectionKeySchema = z.enum([
  "perimetro_escluso",
  "fase_successiva",
  "garanzia",
  "proprieta_software",
  "costi_terze_parti",
  "note_finali",
]);

export const sectionConfigSchema = z.object({
  // Standard (elenco chiuso) o personalizzata (`custom-…`, aggiunta dall'utente).
  key: z.union([
    sectionKeySchema,
    z.string().regex(CUSTOM_SECTION_KEY, "Sezione non valida"),
  ]),
  // Facoltativo anche sulle personalizzate: "Aggiungi sezione" la crea senza
  // titolo, e un titolo obbligatorio fermerebbe l'autosalvataggio dell'intero
  // documento. Il renderer salta le personalizzate ancora senza titolo.
  title: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().max(200).optional(),
  ),
  enabled: z.boolean(),
  position: z.coerce.number().int().min(0),
  contentHtml: optHtml,
});

/** Clausola selezionata sul preventivo (snapshot, vedi QuoteClause). */
export const quoteClauseSchema = z.object({
  id: z.string().optional(),
  sourceTemplateId: z.string().optional(),
  title: z.string().trim().min(1, "Titolo clausola richiesto").max(500),
  bodyHtml: z.string().min(1, "Testo clausola richiesto").max(100_000),
  position: z.coerce.number().int().min(0),
});

/** Clausola della libreria riutilizzabile (QuoteClauseTemplate). */
export const quoteClauseTemplateCreateSchema = z.object({
  title: z.string().trim().min(1, "Titolo richiesto").max(500),
  bodyHtml: z.string().min(1, "Testo richiesto").max(100_000),
  position: z.coerce.number().int().min(0).default(0),
  // `z.coerce.boolean()` leggerebbe la stringa "false" come true: si accetta il
  // booleano vero o la coppia di stringhe del form, come in settings.schema.ts.
  isActive: z
    .union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")])
    .default(true),
});

export const quoteClauseTemplateUpdateSchema =
  quoteClauseTemplateCreateSchema.partial();

export const createQuoteSchema = z.object({
  clientId: z.string().min(1, "Cliente richiesto"),
  projectId: optStr,
  issuedByUserId: optStrNullable,
  // Chi risulta autore del preventivo; assente = l'utente che lo crea.
  createdById: optStr,
  title: optStr,
  issueDate: optDate,
  validUntil: optDate,
  notes: optStr,
  terms: optStr,
  discountAmount: z.coerce.number().min(0).default(0),
  taxRate: optNum,
  lines: z.array(quoteLineSchema).min(1, "Almeno una riga"),
});

export const updateQuoteSchema = createQuoteSchema.omit({ createdById: true }).extend({
  // Token di concorrenza ottimistica: se valorizzato, l'update fallisce con
  // ConflictError se il preventivo è stato modificato nel frattempo da altri.
  expectedUpdatedAt: optDate,
});

/**
 * Aggiornamento PARZIALE del documento preventivo (editor): ogni campo è
 * opzionale perché l'editor salva di continuo e manda solo ciò che è cambiato.
 *
 * Due assenze volute:
 * - `notes`/`terms`: colonne collaborative Yjs, scritte solo dal sidecar —
 *   un salvataggio del documento non deve mai sovrascriverle;
 * - `status`: il cambio di stato ha il suo flusso (changeQuoteStatus), con
 *   transizioni, audit e timeline.
 *
 * `lines` non ha `.min(1)` (a differenza di createQuoteSchema): una bozza in
 * lavorazione può legittimamente non avere ancora nessuna fase.
 */
export const updateQuoteDocumentSchema = z.object({
  clientId: optStr,
  // "" = scollega il progetto (null); assente = non toccare. Va con il cliente:
  // il service verifica che il progetto sia di quel cliente.
  projectId: optStrNullable,
  title: optStrNullable,
  subtitle: optStrNullable,
  subject: optStrNullable,
  introHtml: optHtmlNullable,
  issueDate: optDateNullable,
  validUntil: optDateNullable,
  discountAmount: optNum,
  taxRate: optNum,
  templateId: optStr,
  lines: z.array(quoteLineSchema).optional(),
  timelineItems: z.array(timelineItemSchema).max(50).optional(),
  sectionsConfig: z
    .array(sectionConfigSchema)
    .max(MAX_QUOTE_SECTIONS)
    .refine(
      (sections) => new Set(sections.map((s) => s.key)).size === sections.length,
      "Sezioni duplicate",
    )
    .optional(),
  // Rimpiazzo completo: le clausole portano il proprio id, quindi il client
  // manda la lista finale e il repository ci fa sopra il diff.
  clauses: z.array(quoteClauseSchema).optional(),
  expectedUpdatedAt: optDate,
});

/**
 * Note e termini di un preventivo (colonne collaborative): scritti a parte dal
 * documento, che per scelta non li tocca mai. "" li svuota, assente = invariato.
 */
export const updateQuoteTextsSchema = z
  .object({
    notes: z.string().trim().max(5000).optional(),
    terms: z.string().trim().max(5000).optional(),
  })
  .refine((v) => v.notes !== undefined || v.terms !== undefined, {
    message: "Indica almeno note o termini",
  });

/** Cambio di emittente e/o creatore di un preventivo esistente. */
export const updateQuoteAttributionSchema = z
  .object({
    issuedByUserId: z.string().trim().min(1).optional(),
    createdById: z.string().trim().min(1).optional(),
  })
  .refine((v) => v.issuedByUserId !== undefined || v.createdById !== undefined, {
    message: "Indica almeno un emittente o un creatore",
  });

export const changeQuoteStatusSchema = z.object({
  status: z.nativeEnum(QuoteStatus),
});

/**
 * Requisiti MINIMI perché una bozza possa diventare una versione immutabile
 * (vedi quote-version.service.ts). Non è la validazione di un input esterno: è
 * il contratto del documento, molto più severo di `updateQuoteDocumentSchema`
 * — l'editor deve poter salvare una bozza a metà, ma un documento congelato e
 * mandato al cliente non può essere senza cliente, senza titolo o senza fasi.
 *
 * I messaggi sono scritti per essere LETTI dall'utente: il service li raccoglie
 * tutti (`safeParse`, non `parse`) e li mostra in un unico errore, così chi
 * preme "Genera versione" vede in una volta sola tutto ciò che manca.
 */
export const quoteVersionReadySchema = z.object({
  clientId: z.string().trim().min(1, "manca il cliente"),
  clientExists: z
    .boolean()
    .refine((v) => v, { message: "il cliente collegato non esiste più" }),
  title: z.string().trim().min(1, "manca il titolo del documento"),
  lines: z
    .array(
      z.object({
        title: z.string().trim().min(1, "una fase è senza titolo"),
        unitPrice: z.number().min(0, "una fase ha un prezzo negativo"),
      }),
    )
    .min(1, "serve almeno una fase"),
});

export const listQuotesQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(QuoteStatus).optional(),
  clientId: optStr,
  /** Solo i preventivi collegati a questo progetto (card Economico del progetto). */
  projectId: optStr,
  search: optStr,
  sort: z.enum(["createdAt", "client"]).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
});
