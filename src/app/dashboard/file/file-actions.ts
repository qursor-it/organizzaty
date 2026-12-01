"use server";

import { actionError, type ActionResult } from "@/lib/action-result";
import { requireUser } from "@/lib/auth";
import { messageFromError, ValidationError } from "@/lib/errors";
import {
  deleteAttachment,
  moveFileToFolder,
  renameFile,
  uploadDirectFile,
} from "@/modules/attachments/attachment.service";
import { MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";

export type FileActionResult = { ok: true } | { ok: false; error: string };

// Nessun revalidatePath, come per le cartelle: i chiamanti fanno
// `router.refresh()` al successo (vedi use-form-action.ts / ConfirmDeleteButton).

/**
 * Caricamento diretto di un file nella cartella corrente (`folderId` vuoto =
 * radice). Come `uploadAttachmentAction` restituisce l'esito: il chiamante
 * mostra il toast per singolo file mentre gli altri dell'elenco proseguono.
 */
export async function uploadDirectFileAction(formData: FormData): Promise<ActionResult> {
  try {
    const actor = await requireUser();
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new ValidationError("Nessun file selezionato");
    }
    // Prima di `arrayBuffer()`: un file oltre il limite non va nemmeno letto in
    // memoria (stesso ordine di uploadAttachmentAction).
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new ValidationError("File troppo grande");
    }
    const data = Buffer.from(await file.arrayBuffer());
    await uploadDirectFile(
      actor,
      { folderId: formData.get("folderId") },
      {
        fileName: file.name,
        mimeType: file.type,
        size: file.size,
        data,
      },
    );
    return { ok: true };
  } catch (error) {
    // Il messaggio va al chiamante (che mostra il toast); qui resta la traccia
    // server-side, l'unica che il browser non vede.
    console.error("[file-upload-action] ERRORE:", error);
    return actionError(error);
  }
}

/** Eliminazione definitiva di un file (nessun cestino, come per gli allegati). */
export async function deleteFileAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await deleteAttachment(actor, String(formData.get("id") ?? ""));
}

/** Sposta un caricamento diretto in un'altra cartella (`null` = radice). */
export async function moveFileAction(
  id: string,
  folderId: string | null,
): Promise<FileActionResult> {
  try {
    const actor = await requireUser();
    await moveFileToFolder(actor, { id, folderId });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Rinomina un file (cambia solo l'etichetta, la chiave sullo storage resta). */
export async function renameFileAction(
  id: string,
  fileName: string,
): Promise<FileActionResult> {
  try {
    const actor = await requireUser();
    await renameFile(actor, { id, fileName });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}
