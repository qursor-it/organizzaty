import type { NoteKind } from "@/modules/notes/note.types";

export interface NoteFolderData {
  id: string;
  name: string;
  /** Sezione dell'albero: board Note o Knowledge Base. Ereditata dal padre. */
  kind: NoteKind;
  parentId: string | null;
  createdById: string;
  sortOrder: number;
  isPublic: boolean;
  allowedViewerIds: string[];
  createdAt: Date;
}
