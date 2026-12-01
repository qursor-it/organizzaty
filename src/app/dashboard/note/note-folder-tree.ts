import type { FolderTreeNode as GenericFolderTreeNode } from "@/lib/folder-tree";
import type { NoteFolderData } from "@/modules/note-folders/note-folder.types";

/**
 * Helper d'albero delle cartelle note. Le funzioni pure vivono in
 * `src/lib/folder-tree.ts` (condivise con le cartelle file): qui restano solo
 * l'alias tipizzato sulle cartelle note e le parti note-specifiche, così gli
 * import esistenti della sezione Note non cambiano.
 */
export {
  ancestorIds,
  buildFolderTree,
  flattenFolderTree,
  folderPathLabel,
  parentFolderName,
  rollupFolderCounts,
} from "@/lib/folder-tree";

/** Nodo dell'albero cartelle note (nodo generico tipizzato su `NoteFolderData`). */
export type FolderTreeNode = GenericFolderTreeNode<NoteFolderData>;

/**
 * Espansione dell'albero persistita in localStorage (mirror di
 * `readExpanded`/`writeExpanded` in note-tree-panel.tsx, duplicato apposta qui
 * — file "vanilla" senza "use client" — così `FolderActionsMenu` può marcare
 * una cartella come espansa senza dipendere dallo stato React dell'albero,
 * che vive in un componente diverso e non è raggiungibile da lì).
 */
const EXPANDED_STORAGE_KEY = "note:tree:expanded";

function readExpandedFolderIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(EXPANDED_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

/**
 * Marca una cartella come espansa (es. subito dopo aver creato una
 * sottocartella dal kebab): al prossimo mount/lettura dell'albero, `parentId`
 * comparirà già aperto e la nuova sottocartella sarà visibile.
 */
export function addExpandedFolderId(parentId: string): void {
  const ids = readExpandedFolderIds();
  if (ids.has(parentId)) return;
  ids.add(parentId);
  try {
    window.localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // localStorage non disponibile: non bloccante, la sottocartella resta
    // comunque creata — semplicemente non si auto-espande.
  }
}
