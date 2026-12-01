import { z } from "zod";

// "" da UI (select/drop sulla radice "Caricamenti diretti") deve significare
// "azzera" (null), non "non toccare" (undefined) — come per le altre FK
// "azzerabili".
const optIdNullable = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().min(1).nullable(),
);

export const createFileFolderSchema = z.object({
  name: z.string().trim().min(1, "Nome richiesto").max(100),
  parentId: optIdNullable.optional(),
});

export const updateFileFolderSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1, "Nome richiesto").max(100),
});

export const deleteFileFolderSchema = z.object({
  id: z.string().min(1),
  // false (default) = tieni il contenuto, risalendolo di un livello; true =
  // elimina anche file e sottocartelle al suo interno. Attenzione: per i file
  // l'eliminazione è definitiva anche sullo storage (nessun cestino).
  deleteContents: z.boolean().optional().default(false),
});

export const moveFileFolderSchema = z.object({
  id: z.string().min(1),
  parentId: optIdNullable,
});

export const reorderFileFoldersSchema = z.object({
  parentId: optIdNullable,
  orderedIds: z.array(z.string().min(1)).max(500),
});

/** Imposta la visibilità di una cartella (pubblica o privata + utenti autorizzati). */
export const setFileFolderVisibilitySchema = z.object({
  isPublic: z.boolean(),
  allowedViewerIds: z.array(z.string().min(1)).max(200),
});
