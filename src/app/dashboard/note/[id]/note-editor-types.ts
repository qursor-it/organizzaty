import type { NoteFolderData } from "@/modules/note-folders/note-folder.types";
import type { NoteData } from "@/modules/notes/note.types";

/** Entità collegate a una nota (progetto/task/lead/preventivo/fattura), sola
 * lettura nel pannello Dettagli — v. sezione "Collegamenti" del piano Fase 3.
 * Risolte lato server (page.tsx): un collegamento che l'attore non può più
 * vedere (permesso mancante, entità cancellata) è semplicemente assente qui,
 * non un errore — la sezione si limita a non mostrare quella riga. */
export interface NoteLinkView {
  type: "project" | "task" | "lead" | "quote" | "invoice";
  label: string;
  href: string;
}

/** Props condivise tra l'editor TEXT e quello CANVAS (v. note-editor-page.tsx
 * / note-canvas-page.tsx), popolate dalla rotta server `page.tsx`. */
export interface NoteAttachmentView {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

export interface NoteEditorSharedProps {
  note: NoteData;
  folders: NoteFolderData[];
  clients: { id: string; name: string }[];
  /** `clientId` serve a filtrare le opzioni progetto sul cliente selezionato
   * (v. note-details-panel.tsx / use-note-project-breadcrumb.ts). */
  projects: { id: string; name: string; clientId: string }[];
  users: { id: string; name: string }[];
  links: NoteLinkView[];
  attachments: NoteAttachmentView[];
  /** Limite upload server (`MAX_UPLOAD_BYTES`), inoltrato ad AttachmentSection. */
  maxUploadBytes?: number;
  canEdit: boolean;
  isAuthor: boolean;
  authorName?: string;
  clientName?: string;
  actorId: string;
}
