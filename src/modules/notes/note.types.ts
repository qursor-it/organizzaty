import type { z } from "zod";
import type {
  createNoteSchema,
  listFolderNotesQuerySchema,
  listNotesQuerySchema,
  noteColorSchema,
  noteKindSchema,
  updateNoteSchema,
} from "./note.schema";

export type CreateNoteInput = z.infer<typeof createNoteSchema>;
export type UpdateNoteInput = z.infer<typeof updateNoteSchema>;
export type ListNotesQuery = z.infer<typeof listNotesQuerySchema>;
export type ListFolderNotesQuery = z.infer<typeof listFolderNotesQuerySchema>;
export type NoteSort = ListNotesQuery["sort"];

export type NoteType = "TEXT" | "CANVAS" | "SHEET";
/**
 * Sezione di appartenenza della nota (enum DB `NoteKind`): "NOTE" = board Note,
 * "KNOWLEDGE" = Knowledge Base. Ortogonale a `NoteType` (editor/contenuto).
 */
export type NoteKind = z.infer<typeof noteKindSchema>;
/** Token di tinta ammessi per `Note.color` (whitelist Zod, non un enum DB). */
export type NoteColor = z.infer<typeof noteColorSchema>;

export interface NoteData {
  id: string;
  authorId: string;
  clientId: string | null;
  leadId: string | null;
  projectId: string | null;
  quoteId: string | null;
  invoiceId: string | null;
  title: string | null;
  type: NoteType;
  /** Sezione: board Note o Knowledge Base. Immutabile dopo la creazione. */
  kind: NoteKind;
  content: string;
  /** ID esterno per import idempotenti (null = creata da UI). */
  externalId: string | null;
  folderId: string | null;
  sortOrder: number;
  /** Nota fissata in cima alla board (sezione "Fissate"). */
  pinned: boolean;
  /**
   * Tinta di sfondo soft della card; `null` = nessun colore. Colonna DB libera
   * (`string`, non l'enum stretto `NoteColor`): la whitelist è imposta da Zod
   * in scrittura (create/update), non da un vincolo DB — di proposito, per
   * poter aggiungere tinte senza migration. In lettura il tipo resta la
   * stringa "vera" della colonna.
   */
  color: string | null;
  isPublic: boolean;
  allowedViewerIds: string[];
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

/**
 * Riga dei risultati del picker "collega una nota a un task": il minimo per
 * riconoscere la nota nella lista. Cliente e progetto arrivano già risolti
 * (id + nome) perché la ricerca matcha anche i loro nomi: senza il nome, un
 * risultato trovato "per cliente" sembrerebbe comparire senza motivo.
 */
/** Voce del picker `[[`: quanto serve per mostrarla e per costruirne il link. */
export interface NoteLinkOption {
  id: string;
  title: string | null;
  kind: NoteKind;
}

export interface TaskPickerNote {
  id: string;
  title: string | null;
  type: NoteType;
  content: string;
  clientId: string | null;
  clientName: string | null;
  projectId: string | null;
  projectName: string | null;
}

export interface PaginatedNotes {
  items: NoteData[];
  total: number;
  page: number;
  pageSize: number;
}
