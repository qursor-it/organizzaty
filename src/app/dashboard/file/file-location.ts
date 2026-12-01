/**
 * Contesto corrente della pagina Gestione File, derivato dai query param
 * (`?folder=`, `?view=clients`, `?client=`, `?type=`). Condiviso tra la pagina
 * server (page.tsx), la board e l'albero laterale — vive in un file a parte per
 * evitare un import circolare tra file-board.tsx e file-tree-panel.tsx (stessa
 * ragione di note-location.ts).
 */
export type FileLocation =
  /** Panoramica: card spazio occupato + tutti i file visibili. */
  | { type: "all" }
  /** Area caricamenti diretti: `folderId` null = radice. */
  | { type: "folder"; folderId: string | null }
  /** Indice dei clienti a tile. */
  | { type: "clients-index" }
  /** Cartella virtuale di un cliente: tutti i suoi file, di qualunque entità. */
  | { type: "client"; clientId: string; clientName: string }
  /**
   * Categoria virtuale per tipo di entità collegata; `entityType` vale anche
   * `DIRECT_FILE_FILTER` ("direct") per l'insieme dei caricamenti diretti,
   * cartelle comprese.
   */
  | { type: "category"; entityType: string };
