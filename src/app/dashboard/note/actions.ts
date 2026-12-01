"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import { readCollabField } from "@/lib/collab/form-field";
import {
  assignNoteClient,
  assignNoteProject,
  createNote,
  deleteNote,
  duplicateNote,
  emptyNoteTrash,
  moveNoteToFolder,
  reorderNotes,
  restoreNote,
  setNoteVisibility,
  unlinkNoteProject,
  updateNote,
} from "@/modules/notes/note.service";
import type { NoteKind } from "@/modules/notes/note.types";

export interface NoteState {
  error?: string;
  success?: string;
  /** Nota appena creata (createNoteAction): il modal la apre nell'editor. */
  noteId?: string;
}

export async function createNoteAction(
  _prev: NoteState,
  formData: FormData,
): Promise<NoteState> {
  try {
    const actor = await requireUser();
    const note = await createNote(actor, {
      title: String(formData.get("title") ?? ""),
      type: String(formData.get("type") ?? ""),
      // Sezione di destinazione (board Note o Knowledge Base). Campo assente o
      // vuoto = "NOTE" (default di `createNoteSchema`): i form storici, che non
      // lo inviano, continuano a creare note operative.
      kind: String(formData.get("kind") ?? ""),
      content: String(formData.get("content") ?? ""),
      clientId: String(formData.get("clientId") ?? ""),
      projectId: String(formData.get("projectId") ?? ""),
      folderId: String(formData.get("folderId") ?? ""),
      isPublic: formData.get("isPublic") === "true",
      allowedViewerIds: formData.getAll("allowedViewerIds").map(String),
    });
    return { success: "Nota creata", noteId: note.id };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function updateNoteAction(
  _prev: NoteState,
  formData: FormData,
): Promise<NoteState> {
  try {
    const actor = await requireUser();
    const id = String(formData.get("id") ?? "");
    // In modifica il corpo della nota è di norma un documento collaborativo
    // live (Yjs + Hocuspocus, vedi CollabEditor): in quel caso il form non
    // porta alcun campo "content" e questa Server Action non deve
    // leggerlo/inviarlo, altrimenti sovrascriverebbe con un valore stantio la
    // colonna Note.content che il sidecar persiste in autonomia. Se invece il
    // sidecar/WS non è raggiungibile, CollabEditor degrada a un editor
    // classico form-submitted (vedi readCollabField) e "content" arriva
    // davvero col form: in quel caso va scritto.
    await updateNote(actor, id, {
      title: String(formData.get("title") ?? ""),
      content: readCollabField(formData, "content"),
    });
    return { success: "Nota aggiornata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function deleteNoteAction(
  _prev: NoteState,
  formData: FormData,
): Promise<NoteState> {
  try {
    const actor = await requireUser();
    await deleteNote(actor, String(formData.get("id") ?? ""));
    return { success: "Nota eliminata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function restoreNoteAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await restoreNote(actor, String(formData.get("id") ?? ""));
  revalidatePath("/dashboard/note");
}

export async function emptyNoteTrashAction(): Promise<void> {
  const actor = await requireUser();
  await emptyNoteTrash(actor);
  revalidatePath("/dashboard/note");
}

export type ReorderResult = { ok: true } | { ok: false; error: string };

/** Drag&drop nella board: nuovo ordine (ed eventuale nuova cartella) di un set di note. */
export async function reorderNotesAction(
  folderId: string | null,
  orderedIds: string[],
  kind: NoteKind = "NOTE",
): Promise<ReorderResult> {
  try {
    const actor = await requireUser();
    await reorderNotes(actor, { folderId, orderedIds, kind });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Drag di una nota su una tile cartella non ancora aperta: la sposta lì (in coda). */
export async function moveNoteToFolderAction(
  id: string,
  folderId: string | null,
): Promise<ReorderResult> {
  try {
    const actor = await requireUser();
    await moveNoteToFolder(actor, { id, folderId });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Drag di una nota su una tile cliente: entra nell'albero virtuale Clienti/<nome>. */
export async function assignNoteClientAction(
  id: string,
  clientId: string,
): Promise<ReorderResult> {
  try {
    const actor = await requireUser();
    await assignNoteClient(actor, { id, clientId });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Assegna/riassegna il progetto di una nota (pannello Dettagli dell'editor nota). */
export async function assignNoteProjectAction(
  id: string,
  projectId: string,
): Promise<ReorderResult> {
  try {
    const actor = await requireUser();
    await assignNoteProject(actor, { id, projectId });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Toglie il progetto da una nota (pannello Dettagli dell'editor nota). */
export async function unlinkNoteProjectAction(id: string): Promise<ReorderResult> {
  try {
    const actor = await requireUser();
    await unlinkNoteProject(actor, { id });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Autosave della visibilità di una nota (sidebar Dettagli del modal). */
export async function setNoteVisibilityAction(
  id: string,
  isPublic: boolean,
  allowedViewerIds: string[],
): Promise<ReorderResult> {
  try {
    const actor = await requireUser();
    await setNoteVisibility(actor, id, { isPublic, allowedViewerIds });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Rinomina rapida dal kebab della card (ResponsiveModal con un solo campo). */
export async function renameNoteAction(id: string, title: string): Promise<ReorderResult> {
  try {
    const actor = await requireUser();
    await updateNote(actor, id, { title });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Fissa/rilascia una nota (sezione "Fissate" della board) dal kebab della card. */
export async function setNotePinnedAction(id: string, pinned: boolean): Promise<ReorderResult> {
  try {
    const actor = await requireUser();
    await updateNote(actor, id, { pinned });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Tinta di sfondo della card (o nessuna) dal kebab della card. */
export async function setNoteColorAction(
  id: string,
  color: string | null,
): Promise<ReorderResult> {
  try {
    const actor = await requireUser();
    await updateNote(actor, id, { color });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/**
 * Duplica una nota (kebab della card, quick-view, pagina della nota). Ritorna
 * l'id della copia: dalla pagina della nota il client ci naviga subito, dalla
 * board lo usa per l'azione "Apri" del toast.
 */
export async function duplicateNoteAction(
  id: string,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const actor = await requireUser();
    const copy = await duplicateNote(actor, id);
    return { ok: true, id: copy.id };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}
