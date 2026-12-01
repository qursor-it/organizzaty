/**
 * Helper puri per gli alberi di cartelle, condivisi tra le sezioni che li usano
 * (cartelle note, cartelle file). Nessuna dipendenza da Prisma, dai moduli o dal
 * DOM: ogni chiamante passa il proprio tipo di cartella e lo riceve indietro
 * intatto (generics su una forma strutturale minima).
 */

/** Forma minima di una cartella per gli helper d'albero. */
export interface FolderLike {
  id: string;
  name: string;
  parentId: string | null;
  sortOrder: number;
  createdAt: Date;
}

/** Nodo dell'albero cartelle con profondità (per l'indentazione) e figli diretti. */
export type FolderTreeNode<T extends FolderLike = FolderLike> = T & {
  depth: number;
  children: FolderTreeNode<T>[];
};

/** Costruisce l'albero (radici + figli ricorsivi) da un elenco piatto di cartelle visibili. */
export function buildFolderTree<T extends FolderLike>(folders: T[]): FolderTreeNode<T>[] {
  const byParent = new Map<string | null, T[]>();
  for (const f of folders) {
    const key = f.parentId ?? null;
    const list = byParent.get(key);
    if (list) list.push(f);
    else byParent.set(key, [f]);
  }
  function build(parentId: string | null, depth: number): FolderTreeNode<T>[] {
    const children = byParent.get(parentId) ?? [];
    return children.map((f) => ({ ...f, depth, children: build(f.id, depth + 1) }));
  }
  return build(null, 0);
}

/** Appiattisce l'albero in ordine depth-first (per i picker "Cartella" / "Sposta in cartella…"). */
export function flattenFolderTree<N extends { children: N[] }>(nodes: N[]): N[] {
  const out: N[] = [];
  function walk(list: N[]) {
    for (const n of list) {
      out.push(n);
      walk(n.children);
    }
  }
  walk(nodes);
  return out;
}

/**
 * Conteggio "rollup" per cartella: proprio + di tutti i discendenti, a partire
 * dai conteggi diretti (es. `getNoteCountsByFolder`). Usato dall'albero laterale,
 * dove il numero mostrato accanto a una cartella con sottocartelle è il totale
 * di tutto il suo contenuto, non solo di quello diretto.
 */
export function rollupFolderCounts<N extends { id: string; children: N[] }>(
  nodes: N[],
  directCounts: Record<string, number>,
): Map<string, number> {
  const result = new Map<string, number>();
  function sum(node: N): number {
    let total = directCounts[node.id] ?? 0;
    for (const child of node.children) total += sum(child);
    result.set(node.id, total);
    return total;
  }
  for (const n of nodes) sum(n);
  return result;
}

/** Etichetta "Genitore / Cartella" per la cartella indicata (breadcrumb corto del subtitle board). */
export function folderPathLabel<T extends FolderLike>(
  folders: T[],
  folderId: string | null,
): string | null {
  if (!folderId) return null;
  const byId = new Map(folders.map((f) => [f.id, f]));
  const folder = byId.get(folderId);
  if (!folder) return null;
  const chain: string[] = [];
  let cursor: T | undefined = folder;
  while (cursor) {
    chain.unshift(cursor.name);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return chain.join(" / ");
}

/** Nome del genitore diretto di una cartella (per "N note · dentro <parent>"). */
export function parentFolderName<T extends FolderLike>(
  folders: T[],
  folderId: string,
): string | null {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const folder = byId.get(folderId);
  if (!folder?.parentId) return null;
  return byId.get(folder.parentId)?.name ?? null;
}

/** Id di tutti gli antenati di una cartella (genitore, nonno, …), radice esclusa. */
export function ancestorIds<T extends FolderLike>(folders: T[], folderId: string): string[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const chain: string[] = [];
  let cursor = byId.get(folderId)?.parentId ?? null;
  while (cursor) {
    chain.push(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return chain;
}

/**
 * Pruning degli orfani: da un insieme di cartelle DIRETTAMENTE visibili, scarta
 * quelle il cui `parentId` non è nell'insieme, a cascata (scartare una cartella
 * può orfanare i suoi figli). Risultato: solo le cartelle la cui intera catena di
 * antenati è visibile — così una sottocartella pubblica dentro una cartella
 * privata non trapela e i breadcrumb non si spezzano.
 *
 * Vive qui (e non in un service) perché è pura e serve a più moduli cartelle,
 * che non devono importarsi a vicenda.
 */
export function pruneOrphans<T extends { id: string; parentId: string | null }>(
  folders: T[],
): T[] {
  const present = new Set(folders.map((f) => f.id));
  let changed = true;
  while (changed) {
    changed = false;
    for (const f of folders) {
      if (!present.has(f.id)) continue;
      if (f.parentId !== null && !present.has(f.parentId)) {
        present.delete(f.id);
        changed = true;
      }
    }
  }
  return folders.filter((f) => present.has(f.id));
}
