"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import {
  createFileFolder,
  deleteFileFolder,
  moveFileFolder,
  renameFileFolder,
  reorderFileFolders,
  setFileFolderVisibility,
} from "@/modules/file-folders/file-folder.service";

export interface FileFolderActionState {
  error?: string;
  success?: string;
  folderId?: string;
}

// Nessun revalidatePath: queste action passano da `useFormAction`, che al
// successo fa `router.refresh()` lato client. Vedi use-form-action.ts — con
// `revalidatePath` il re-render della route entrerebbe nel `isPending`
// dell'azione e il bottone resterebbe su "Salvataggio…" a mutation conclusa.

export async function createFileFolderAction(
  _prev: FileFolderActionState,
  formData: FormData,
): Promise<FileFolderActionState> {
  try {
    const actor = await requireUser();
    const folder = await createFileFolder(actor, {
      name: formData.get("name"),
      parentId: formData.get("parentId"),
    });
    return { success: "Cartella creata", folderId: folder.id };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function renameFileFolderAction(
  _prev: FileFolderActionState,
  formData: FormData,
): Promise<FileFolderActionState> {
  try {
    const actor = await requireUser();
    await renameFileFolder(actor, {
      id: formData.get("id"),
      name: formData.get("name"),
    });
    return { success: "Cartella rinominata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function deleteFileFolderAction(
  _prev: FileFolderActionState,
  formData: FormData,
): Promise<FileFolderActionState> {
  try {
    const actor = await requireUser();
    await deleteFileFolder(actor, {
      id: formData.get("id"),
      deleteContents: formData.get("deleteContents") === "true",
    });
    return { success: "Cartella eliminata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export type FileFolderResult = { ok: true } | { ok: false; error: string };

/** Sposta una cartella dentro un'altra (o a primo livello). */
export async function moveFileFolderAction(
  id: string,
  parentId: string | null,
): Promise<FileFolderResult> {
  try {
    const actor = await requireUser();
    await moveFileFolder(actor, { id, parentId });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Nuovo ordinamento delle cartelle sorelle. */
export async function reorderFileFoldersAction(
  parentId: string | null,
  orderedIds: string[],
): Promise<FileFolderResult> {
  try {
    const actor = await requireUser();
    await reorderFileFolders(actor, { parentId, orderedIds });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Autosave della visibilità di una cartella (dialog del kebab cartella). */
export async function setFileFolderVisibilityAction(
  id: string,
  isPublic: boolean,
  allowedViewerIds: string[],
): Promise<FileFolderResult> {
  try {
    const actor = await requireUser();
    await setFileFolderVisibility(actor, id, { isPublic, allowedViewerIds });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}
