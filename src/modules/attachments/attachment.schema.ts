import { z } from "zod";
import {
  optionalString,
  paginationSchema,
  sortDirectionSchema,
} from "@/lib/validation";

/** Entità a cui si può allegare un file in V1 (estendibile). */
export const ATTACHMENT_ENTITY_TYPES = [
  "client",
  "project",
  "quote",
  "invoice",
  "lead",
  // CV e documenti di un candidato (Colloqui): si leggono con il modulo candidates.
  "candidate",
  "task",
  "note",
  // Condivisioni file esterne: `entityId` è l'id della FileShare. Copre sia i
  // file messi a disposizione nel link sia quelli ricevuti da fuori — chi li
  // vede/gestisce lo decide il modulo file_shares (vedi attachment.service).
  "file_share",
] as const;

export const attachmentEntityTypeSchema = z.enum(ATTACHMENT_ENTITY_TYPES);

/** Entità i cui allegati sono dati economici (solo owner/admin). */
export const ECONOMIC_ENTITY_TYPES = new Set(["quote", "invoice"]);

/** Whitelist MIME consentiti per l'upload. */
export const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  // Sanificato al caricamento (vedi `sanitizeSvg`), mai salvato così com'è.
  "image/svg+xml",
  "text/plain",
  "text/csv",
  "application/zip",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

/** Alias MIME dichiarati da alcuni browser/OS, normalizzati al tipo canonico
 * prima della whitelist (es. gli .zip su Windows arrivano come
 * application/x-zip-compressed). */
const MIME_ALIASES: Record<string, string> = {
  "application/x-zip-compressed": "application/zip",
  "application/x-zip": "application/zip",
  "multipart/x-zip": "application/zip",
};

export function normalizeMimeType(mime: string): string {
  // `hasOwn`: la chiave arriva dal client — un mime "constructor"/"__proto__"
  // non deve pescare proprietà ereditate dal prototipo dell'oggetto.
  return Object.hasOwn(MIME_ALIASES, mime) ? MIME_ALIASES[mime] : mime;
}

/**
 * Limite di upload usato quando `MAX_UPLOAD_BYTES` non è configurato. Esportato
 * a parte perché i componenti client non leggono `process.env` (la variabile non
 * è `NEXT_PUBLIC_`): ricevono il limite reale come prop dal server component che
 * li monta e ripiegano su questo default quando la prop manca.
 */
export const DEFAULT_MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export const MAX_UPLOAD_BYTES = Number(
  process.env.MAX_UPLOAD_BYTES ?? DEFAULT_MAX_UPLOAD_BYTES,
);

export const uploadMetaSchema = z.object({
  entityType: attachmentEntityTypeSchema,
  entityId: z.string().min(1),
});

/**
 * Famiglie MIME per il filtro "tipo file" della vista documentale globale.
 * Partizione completa di ALLOWED_MIME_TYPES: ogni tipo caricabile ricade in
 * esattamente un gruppo (guardia nei test), così il filtro non nasconde file.
 */
export const MIME_GROUPS = {
  images: ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"],
  documents: [
    "application/pdf",
    "text/plain",
    "text/csv",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ],
  archives: ["application/zip"],
} as const satisfies Record<string, readonly string[]>;

export const mimeGroupSchema = z.enum(["images", "documents", "archives"]);

/**
 * Valore del filtro `entityType` che seleziona i CARICAMENTI DIRETTI (righe con
 * entityType/entityId null). Non è un tipo di entità: sta nello stesso enum solo
 * perché la UI usa un unico select "Tipo".
 */
export const DIRECT_FILE_FILTER = "direct";

/**
 * Valore del filtro `folderId` che seleziona la sola RADICE dei caricamenti
 * diretti (`folderId` null). Serve a distinguerla da "cartella qualsiasi"
 * (filtro assente), che in una query string non si esprime con "".
 */
export const ROOT_FOLDER_FILTER = "root";

/** Ordinamento della vista documentale globale. Default: più recenti prima. */
export const fileSortSchema = z
  .enum(["createdAt", "fileSize", "fileName"])
  .default("createdAt");

/** Da query string: "" (select "Tutti") equivale al filtro assente. */
const blankToUndefined = (v: unknown) =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

/** Query della lista globale dei file (pagina Gestione File). */
export const listFilesQuerySchema = paginationSchema.extend({
  /** Ricerca testuale sul nome file (case-insensitive). */
  q: optionalString(200),
  /** Tipo di entità collegata, oppure "direct" per i caricamenti diretti. */
  entityType: z.preprocess(
    blankToUndefined,
    z.enum([...ATTACHMENT_ENTITY_TYPES, DIRECT_FILE_FILTER]).optional(),
  ),
  clientId: optionalString(200),
  /** Id cartella, oppure "root" per la sola radice dei caricamenti diretti. */
  folderId: optionalString(200),
  mimeGroup: z.preprocess(blankToUndefined, mimeGroupSchema.optional()),
  uploadedById: optionalString(200),
  sort: fileSortSchema,
  dir: sortDirectionSchema,
});

/**
 * "" da UI (upload sulla radice "Caricamenti diretti") significa "nessuna
 * cartella" (null), non "non specificato" — stessa convenzione di
 * file-folder.schema.ts.
 */
const folderIdSchema = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().min(1).nullable(),
);

/** Caricamento diretto: nessuna entità, solo la cartella di destinazione. */
export const uploadDirectFileSchema = z.object({
  folderId: folderIdSchema.default(null),
});

/** Spostamento di un file diretto in un'altra cartella (null = radice). */
export const moveFileSchema = z.object({
  id: z.string().min(1),
  folderId: folderIdSchema,
});

/** Rinomina di un file (cambia solo `fileName`, la chiave sullo storage resta). */
export const renameFileSchema = z.object({
  id: z.string().min(1),
  fileName: z.string().trim().min(1, "Nome richiesto").max(200),
});
