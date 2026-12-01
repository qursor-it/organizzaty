import { z } from "zod";
import { externalIdSchema, paginationSchema } from "@/lib/validation";

const optStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().max(200).optional(),
);

/**
 * Titolo in AGGIORNAMENTO: a differenza di `optStr` (creazione, dove "" e
 * "non specificato" sono la stessa cosa: nessun titolo), qui vanno distinti.
 * Le Server Action di rinomina/autosave (`renameNoteAction`, `updateNoteAction`)
 * inviano SEMPRE una stringa, anche "" quando l'utente svuota il campo — serve
 * un canale per azzerare il titolo, non solo per valorizzarlo. `undefined`
 * (chiave assente, es. autosave di pin/colore) resta "nessuna modifica";
 * "" esplicito diventa `null` (colonna svuotata, la card ricade sul fallback
 * "Nota senza titolo"); qualunque altra stringa passa trimmata.
 */
const titleUpdateSchema = z
  .string()
  .trim()
  .max(200)
  .optional()
  .transform((v) => (v === undefined ? undefined : v === "" ? null : v));

/**
 * Whitelist dei colori card ammessi. Colonna DB libera (`Note.color String?`),
 * nessun enum DB di proposito: aggiungere una tinta è un cambio Zod, non una
 * migration. `nullable()` perché "nessun colore" è uno stato esplicito
 * (azzerabile in update), `.optional()` dove va usato in create/update
 * significa "non specificato in questa richiesta".
 */
export const noteColorSchema = z.enum(["amber", "blue", "emerald", "violet", "rose"]);

/**
 * Sezione di appartenenza della nota: "NOTE" (board Note) o "KNOWLEDGE"
 * (Knowledge Base). Sempre con `.default("NOTE")` dove usato: un chiamante che
 * non ne sa nulla (tutti quelli esistenti) continua a vedere e creare note
 * operative. Non compare in `updateNoteSchema`: il kind è immutabile.
 */
export const noteKindSchema = z.enum(["NOTE", "KNOWLEDGE"]);

/** Ordinamento della board Note. Default "updated" (Aggiornata di recente). */
export const noteSortSchema = z
  .enum(["updated", "created", "title", "manual"])
  .default("updated");

export const createNoteSchema = z
  .object({
    title: optStr,
    type: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      z.enum(["TEXT", "CANVAS", "SHEET"]).default("TEXT"),
    ),
    kind: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      noteKindSchema.default("NOTE"),
    ),
    // Facoltativo: il modal "Nuova nota" crea la nota vuota e la apre
    // nell'editor, dove si scrive (o si disegna, o si compila il foglio).
    content: z.string().trim().default(""),
    clientId: optStr,
    leadId: optStr,
    projectId: optStr,
    taskId: optStr,
    quoteId: optStr,
    invoiceId: optStr,
    folderId: optStr,
    pinned: z.boolean().optional(),
    color: noteColorSchema.nullable().optional(),
    // Visibilità impostabile già in creazione (modale "Nuova nota" quick-entry):
    // assente = default applicativo pubblico (v. note.service.ts createNote);
    // la colonna DB resta @default(false), il service la sovrascrive sempre.
    isPublic: z.boolean().optional(),
    allowedViewerIds: z.array(z.string().min(1)).max(200).optional(),
    // ID esterno per import idempotenti (connettore Claude/API). Solo in
    // creazione: updateNoteSchema non lo espone.
    externalId: externalIdSchema.optional(),
  })
  // folderId e clientId sono mutuamente esclusivi (una nota di un cliente vive
  // sotto la cartella virtuale Clienti, mai nell'albero cartelle reali — v.
  // listInFolder): il picker già forza questo lato UI, ma il server deve
  // rifiutarlo comunque se qualcuno li invia entrambi.
  .refine((data) => !(data.folderId && data.clientId), {
    message: "Una nota non può avere sia una cartella che un cliente",
    path: ["folderId"],
  });
// Che la cartella sia della stessa sezione della nota (albero Note vs albero
// KB) non si vede dall'input: lo verifica il service contro la cartella vera.

export const updateNoteSchema = z.object({
  title: titleUpdateSchema,
  content: z.string().trim().min(1).optional(),
  pinned: z.boolean().optional(),
  color: noteColorSchema.nullable().optional(),
});

/**
 * Cestino: volutamente SENZA filtro `kind`. Il cestino è uno solo — una voce
 * KB eliminata deve restare ripristinabile da lì, altrimenti sparirebbe in un
 * bidone che nessuna vista mostra (e `emptyNoteTrash`, che è kind-agnostico,
 * la cancellerebbe definitivamente senza che nessuno l'abbia mai vista).
 */
export const listDeletedNotesQuerySchema = paginationSchema;

export const listNotesQuerySchema = paginationSchema.extend({
  /**
   * Sezione da elencare. Default "NOTE": tutti i chiamanti storici (board,
   * note recenti, picker, sezioni cliente/progetto) passano da qui senza
   * saperne nulla e continuano a non vedere mai le voci della Knowledge Base.
   */
  kind: noteKindSchema.default("NOTE"),
  clientId: optStr,
  leadId: optStr,
  projectId: optStr,
  taskId: optStr,
  quoteId: optStr,
  invoiceId: optStr,
  /** Ricerca testuale libera (titolo + contenuto) — usata dal picker "collega nota esistente". */
  search: optStr,
  /** Ricerca testuale libera della board Note (barra di ricerca dell'albero laterale). */
  q: optStr,
  sort: noteSortSchema,
});

/**
 * Query della board Note filtrata per cartella (`listInFolder`): stesso
 * ordinamento/ricerca della vista aggregata (`listNotesQuerySchema`), ma senza
 * paginazione — `listInFolder` resta "un livello alla volta", non pagina.
 */
export const listFolderNotesQuerySchema = z.object({
  /**
   * Come in `listNotesQuerySchema`, default "NOTE".
   * Qui non è solo simmetria: il primo livello della board (`folderId: null`,
   * `clientId: null`) è esattamente la forma di una voce KB (piatta, senza
   * cartella né cliente) — senza questo filtro la Knowledge Base comparirebbe
   * nella radice della board Note.
   */
  kind: noteKindSchema.default("NOTE"),
  q: optStr,
  sort: noteSortSchema,
});

/** Riordino/spostamento cartella nella board Note o KB (drag&drop). */
export const reorderNotesSchema = z.object({
  folderId: z.string().min(1).nullable(),
  orderedIds: z.array(z.string().min(1)).max(500),
  /** Board su cui si riordina: solo le note di questa sezione sono valide. */
  kind: noteKindSchema.default("NOTE"),
});

/** Sposta una nota su una cartella reale non ancora aperta (drag su una tile). */
export const moveNoteToFolderSchema = z.object({
  id: z.string().min(1),
  folderId: z.string().min(1).nullable(),
});

/** Sposta una nota sotto la cartella virtuale di un cliente (drag su una tile cliente). */
export const assignNoteClientSchema = z.object({
  id: z.string().min(1),
  clientId: z.string().min(1),
});

/** Assegna/riassegna il progetto di una nota (pannello Dettagli dell'editor nota). */
export const assignNoteProjectSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
});

/** Toglie il progetto da una nota (resta comunque nella board Note). */
export const unlinkNoteProjectSchema = z.object({
  id: z.string().min(1),
});

/**
 * Ricerca del picker "collega una nota a un task": un solo termine libero, che
 * il service confronta con titolo/contenuto della nota *e* con il nome del suo
 * cliente e del suo progetto. `min(1)` dopo il trim perché una ricerca vuota
 * non è una ricerca (il chiamante non deve interrogare il server per nulla).
 */
export const searchNotesForTaskPickerSchema = z.object({
  q: z.string().trim().min(1, "Termine di ricerca richiesto").max(200),
});

/**
 * Ricerca del picker `[[` (link da una nota a un'altra): solo sul titolo, in
 * entrambe le sezioni se `kind` manca. Query vuota ammessa: il picker appena
 * aperto mostra le note modificate più di recente, come in Notion.
 */
export const searchNotesForLinkSchema = z.object({
  q: z.string().trim().max(200).default(""),
  kind: noteKindSchema.optional(),
});

/** Collega una nota esistente a un task (dal modal/pagina di modifica task). */
export const assignNoteTaskSchema = z.object({
  id: z.string().min(1),
  taskId: z.string().min(1),
});

/** Scollega una nota da UN task (una nota può averne più di uno collegato). */
export const unlinkNoteTaskSchema = z.object({
  id: z.string().min(1),
  taskId: z.string().min(1),
});

/** Imposta la visibilità di una nota (pubblica o privata + utenti autorizzati). */
export const setNoteVisibilitySchema = z.object({
  isPublic: z.boolean(),
  allowedViewerIds: z.array(z.string().min(1)).max(200),
});
