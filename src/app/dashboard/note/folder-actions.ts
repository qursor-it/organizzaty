"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import {
  createNoteFolder,
  deleteNoteFolder,
  moveNoteFolder,
  renameNoteFolder,
  reorderNoteFolders,
  setNoteFolderVisibility,
} from "@/modules/note-folders/note-folder.service";
import type { NoteKind } from "@/modules/notes/note.types";

export interface NoteFolderActionState {
  error?: string;
  success?: string;
  folderId?: string;
}

// Nessun revalidatePath: queste action passano da `useFormAction`, che al
// successo fa `router.refresh()` lato client. Vedi use-form-action.ts.

export async function createNoteFolderAction(
  _prev: NoteFolderActionState,
  formData: FormData,
): Promise<NoteFolderActionState> {
  try {
    const actor = await requireUser();
    const folder = await createNoteFolder(actor, {
      name: formData.get("name"),
      parentId: formData.get("parentId"),
      // Sezione dell'albero (board Note o KB). Assente (sottocartella dal
      // kebab) = la eredita dal padre, lato service.
      kind: formData.get("kind") ?? undefined,
    });
    return { success: "Cartella creata", folderId: folder.id };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function renameNoteFolderAction(
  _prev: NoteFolderActionState,
  formData: FormData,
): Promise<NoteFolderActionState> {
  try {
    const actor = await requireUser();
    await renameNoteFolder(actor, {
      id: formData.get("id"),
      name: formData.get("name"),
    });
    return { success: "Cartella rinominata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function deleteNoteFolderAction(
  _prev: NoteFolderActionState,
  formData: FormData,
): Promise<NoteFolderActionState> {
  try {
    const actor = await requireUser();
    await deleteNoteFolder(actor, {
      id: formData.get("id"),
      deleteContents: formData.get("deleteContents") === "true",
    });
    return { success: "Cartella eliminata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export type FolderDragResult = { ok: true } | { ok: false; error: string };

/** Drag di una cartella su un'altra tile (o su un breadcrumb): la nidifica lì dentro. */
export async function moveNoteFolderAction(
  id: string,
  parentId: string | null,
): Promise<FolderDragResult> {
  try {
    const actor = await requireUser();
    await moveNoteFolder(actor, { id, parentId });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Drag tra le tile dello stesso livello: nuovo ordinamento delle cartelle sorelle. */
export async function reorderNoteFoldersAction(
  parentId: string | null,
  orderedIds: string[],
  kind: NoteKind = "NOTE",
): Promise<FolderDragResult> {
  try {
    const actor = await requireUser();
    await reorderNoteFolders(actor, { parentId, orderedIds, kind });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Autosave della visibilità di una cartella (dialog sulla card cartella). */
export async function setNoteFolderVisibilityAction(
  id: string,
  isPublic: boolean,
  allowedViewerIds: string[],
): Promise<FolderDragResult> {
  try {
    const actor = await requireUser();
    await setNoteFolderVisibility(actor, id, { isPublic, allowedViewerIds });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}
