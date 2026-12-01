import { z } from "zod";
import { noteKindSchema } from "@/modules/notes/note.schema";

// "" da UI (select/drop su "Note" root) deve significare "azzera" (null),
// non "non toccare" (undefined) — come per le altre FK "azzerabili".
const optIdNullable = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().min(1).nullable(),
);

export const createNoteFolderSchema = z.object({
  name: z.string().trim().min(1, "Nome richiesto").max(100),
  parentId: optIdNullable.optional(),
  // Sezione dell'albero. Opzionale: una sottocartella eredita il kind del
  // padre; una cartella di primo livello senza kind è della board Note.
  kind: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    noteKindSchema.optional(),
  ),
});

export const updateNoteFolderSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1, "Nome richiesto").max(100),
});

export const deleteNoteFolderSchema = z.object({
  id: z.string().min(1),
  // false (default) = tieni il contenuto, risalendolo di un livello; true =
  // elimina anche note e sottocartelle al suo interno (soft delete, nel cestino).
  deleteContents: z.boolean().optional().default(false),
});

export const moveNoteFolderSchema = z.object({
  id: z.string().min(1),
  parentId: optIdNullable,
});

export const reorderNoteFoldersSchema = z.object({
  parentId: optIdNullable,
  orderedIds: z.array(z.string().min(1)).max(500),
  // Albero su cui si riordina: le cartelle dell'altra sezione non esistono qui.
  kind: noteKindSchema.default("NOTE"),
});

/** Imposta la visibilità di una cartella (pubblica o privata + utenti autorizzati). */
export const setNoteFolderVisibilitySchema = z.object({
  isPublic: z.boolean(),
  allowedViewerIds: z.array(z.string().min(1)).max(200),
});
