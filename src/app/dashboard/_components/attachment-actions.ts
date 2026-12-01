"use server";

import { revalidatePath } from "next/cache";
import { actionError, type ActionResult } from "@/lib/action-result";
import { requireUser } from "@/lib/auth";
import { ValidationError } from "@/lib/errors";
import {
  deleteAttachment,
  uploadAttachment,
} from "@/modules/attachments/attachment.service";
import {
  MAX_UPLOAD_BYTES,
  type ATTACHMENT_ENTITY_TYPES,
} from "@/modules/attachments/attachment.schema";

type EntityType = (typeof ATTACHMENT_ENTITY_TYPES)[number];

/**
 * Carica un allegato. Restituisce l'esito invece di lanciare: in produzione il
 * messaggio di un errore lanciato non arriverebbe al toast (vedi ActionResult).
 */
export async function uploadAttachmentAction(
  formData: FormData,
): Promise<ActionResult> {
  try {
    const actor = await requireUser();
    const entityType = String(formData.get("entityType") ?? "") as EntityType;
    const entityId = String(formData.get("entityId") ?? "");
    const clientId = formData.get("clientId")
      ? String(formData.get("clientId"))
      : undefined;
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new ValidationError("Nessun file selezionato");
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new ValidationError("File troppo grande");
    }
    const data = Buffer.from(await file.arrayBuffer());
    await uploadAttachment(actor, {
      entityType,
      entityId,
      fileName: file.name,
      mimeType: file.type,
      size: file.size,
      data,
      clientId,
    });
    revalidatePath("/dashboard");
    return { ok: true };
  } catch (error) {
    // Il messaggio va al chiamante (che mostra il toast); qui resta la traccia
    // server-side, l'unica che il browser non vede.
    console.error("[upload-action] ERRORE:", error);
    return actionError(error);
  }
}

export async function deleteAttachmentAction(
  formData: FormData,
): Promise<void> {
  const actor = await requireUser();
  await deleteAttachment(actor, String(formData.get("id") ?? ""));
}
