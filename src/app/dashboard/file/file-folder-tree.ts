import type { FolderTreeNode as GenericFolderTreeNode } from "@/lib/folder-tree";
import type { FileFolderData } from "@/modules/file-folders/file-folder.types";

/**
 * Parti "file-specifiche" dell'albero cartelle: l'alias tipizzato sulle cartelle
 * file e lo stato di espansione persistito. Le funzioni pure (build/flatten/
 * rollup/percorsi) vivono in `src/lib/folder-tree.ts`, condivise con le note.
 *
 * File "vanilla" senza "use client" apposta: così anche `FolderActionsMenu` può
 * marcare una cartella come espansa senza dipendere dallo stato React
 * dell'albero, che vive in un altro componente e da lì non è raggiungibile.
 */
export type FileFolderTreeNode = GenericFolderTreeNode<FileFolderData>;

const EXPANDED_STORAGE_KEY = "file:tree:expanded";

export function readExpandedFolderIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(EXPANDED_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

export function writeExpandedFolderIds(ids: Set<string>): void {
  try {
    window.localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // localStorage non disponibile: l'espansione non persiste, non bloccante.
  }
}

/**
 * Marca una cartella come espansa (es. subito dopo aver creato una
 * sottocartella dal kebab): alla prossima lettura dell'albero il genitore
 * risulterà già aperto e la nuova sottocartella sarà visibile.
 */
export function addExpandedFolderId(parentId: string): void {
  const ids = readExpandedFolderIds();
  if (ids.has(parentId)) return;
  ids.add(parentId);
  writeExpandedFolderIds(ids);
}
