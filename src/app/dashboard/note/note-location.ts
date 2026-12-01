/**
 * Contesto corrente della board Note, derivato dai query param della pagina
 * (`?folder=`, `?view=clients|recent`, `?client=`). Condiviso tra la pagina
 * server (page.tsx), la board e l'albero laterale — vive in un file a parte
 * per evitare un import circolare tra note-board.tsx e note-tree-panel.tsx.
 */
export type BoardLocation =
  | { type: "all" }
  | { type: "recent" }
  | { type: "folder"; folderId: string }
  | { type: "clients-index" }
  | { type: "client"; clientId: string; clientName: string };
