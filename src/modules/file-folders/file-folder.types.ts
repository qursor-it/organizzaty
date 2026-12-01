export interface FileFolderData {
  id: string;
  name: string;
  parentId: string | null;
  createdById: string;
  sortOrder: number;
  isPublic: boolean;
  allowedViewerIds: string[];
  createdAt: Date;
}

/**
 * File contenuto in una cartella, ridotto a ciò che serve per eliminarne
 * l'oggetto sullo storage durante la delete a cascata.
 */
export interface FileFolderContent {
  id: string;
  storageKey: string;
}
