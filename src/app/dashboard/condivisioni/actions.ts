"use server";

import { actionError, type ActionResult } from "@/lib/action-result";
import { requireUser } from "@/lib/auth";
import { messageFromError, ValidationError } from "@/lib/errors";
import { MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
import {
  addFileToShare,
  assignSubmissionToClient,
  changeSharePassword,
  createShare,
  createShareFromFile,
  deleteShare,
  deleteSubmission,
  markSubmissionReviewed,
  removeFileFromShare,
  restoreShare,
  revokeShare,
  updateShare,
} from "@/modules/file-shares/file-share.service";

/**
 * Azioni della console condivisioni. Ogni verbo è già nel service (permessi,
 * validazione, audit): qui si legge il FormData, si chiama il service e si
 * traduce l'errore in un messaggio da mostrare.
 *
 * LA PASSWORD PASSA DI QUI E BASTA: arriva dal form, va dritta al service e
 * non torna in nessuno stato, non finisce in nessun messaggio e non viene mai
 * loggata — nemmeno nel `console.error` dell'upload, che riceve solo l'errore.
 *
 * Nessuna `revalidatePath`, come per le cartelle e i file (vedi
 * `file-actions.ts` e il commento in `use-form-action.ts`): i chiamanti fanno
 * `router.refresh()` al successo, così il "pending" del bottone misura la
 * mutation e non il re-render della route.
 */

export interface ShareActionState {
  ok?: boolean;
  message?: string;
  error?: string;
  /**
   * Token del link appena creato, per il box "copia il link" che segue la
   * creazione. È l'unico posto in cui il token attraversa un'azione.
   */
  publicToken?: string;
}

export async function createShareAction(
  _prev: ShareActionState,
  formData: FormData,
): Promise<ShareActionState> {
  try {
    const actor = await requireUser();
    const input = {
      type: String(formData.get("type") ?? ""),
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? ""),
      clientId: String(formData.get("clientId") ?? ""),
      password: String(formData.get("password") ?? ""),
      expiresAt: String(formData.get("expiresAt") ?? ""),
    };
    // Dalla sezione File: il link nasce con una copia del file scelto (tipo e cliente li decide il service).
    const attachmentId = String(formData.get("attachmentId") ?? "");
    const share = attachmentId
      ? await createShareFromFile(actor, attachmentId, input)
      : await createShare(actor, input);
    return {
      ok: true,
      message: "Condivisione creata",
      publicToken: share.publicToken,
    };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Modifica dei campi editabili: la password ha un'azione a parte. */
export async function updateShareAction(
  _prev: ShareActionState,
  formData: FormData,
): Promise<ShareActionState> {
  try {
    const actor = await requireUser();
    await updateShare(actor, String(formData.get("id") ?? ""), {
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? ""),
      clientId: String(formData.get("clientId") ?? ""),
      expiresAt: String(formData.get("expiresAt") ?? ""),
    });
    return { ok: true, message: "Condivisione aggiornata" };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Reimposta la password: chi aveva già sbloccato il link deve ridigitarla. */
export async function changeSharePasswordAction(
  _prev: ShareActionState,
  formData: FormData,
): Promise<ShareActionState> {
  try {
    const actor = await requireUser();
    await changeSharePassword(actor, String(formData.get("id") ?? ""), {
      password: String(formData.get("password") ?? ""),
    });
    return { ok: true, message: "Password aggiornata" };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function revokeShareAction(
  _prev: ShareActionState,
  formData: FormData,
): Promise<ShareActionState> {
  try {
    const actor = await requireUser();
    await revokeShare(actor, String(formData.get("id") ?? ""));
    return { ok: true, message: "Link revocato" };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function restoreShareAction(
  _prev: ShareActionState,
  formData: FormData,
): Promise<ShareActionState> {
  try {
    const actor = await requireUser();
    await restoreShare(actor, String(formData.get("id") ?? ""));
    return { ok: true, message: "Link riattivato" };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/**
 * Eliminazione: rilancia invece di incapsulare, perché il chiamante è
 * `ConfirmDeleteButton` (mostra il toast e ricarica da sé).
 */
export async function deleteShareAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await deleteShare(actor, String(formData.get("id") ?? ""));
}

/**
 * Carica un file nella condivisione (un file per volta). Restituisce l'esito
 * come `uploadDirectFileAction`: il chiamante mostra il messaggio accanto al
 * file, mentre qui resta la traccia server-side.
 */
export async function addShareFileAction(formData: FormData): Promise<ActionResult> {
  try {
    const actor = await requireUser();
    const shareId = String(formData.get("shareId") ?? "");
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new ValidationError("Nessun file selezionato");
    }
    // Prima di `arrayBuffer()`: un file oltre il limite non va nemmeno letto
    // in memoria (stesso ordine di uploadDirectFileAction).
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new ValidationError("File troppo grande");
    }
    await addFileToShare(actor, shareId, {
      fileName: file.name,
      mimeType: file.type,
      size: file.size,
      data: Buffer.from(await file.arrayBuffer()),
    });
    return { ok: true };
  } catch (error) {
    console.error("[share-file-upload] ERRORE:", error);
    return actionError(error);
  }
}

/**
 * Toglie un file dalla condivisione. `shareId` è legato dal chiamante e
 * l'`id` arriva dal FormData di `ConfirmDeleteButton` — stessa forma di
 * `removeContactAction` nella sezione clienti.
 */
export async function removeShareFileAction(
  shareId: string,
  formData: FormData,
): Promise<void> {
  const actor = await requireUser();
  await removeFileFromShare(actor, shareId, String(formData.get("id") ?? ""));
}

// --- Inbox "Ricevuti" ---

/**
 * Presa in carico di un invio, nei due versi. Il flag arriva dal chiamante
 * come stringa ("true"/"false"): il menu di riga sa già in che stato si trova
 * la riga, qui non si rilegge il record per invertirlo.
 */
export async function markSubmissionReviewedAction(
  _prev: ShareActionState,
  formData: FormData,
): Promise<ShareActionState> {
  try {
    const actor = await requireUser();
    const reviewed = formData.get("reviewed") === "true";
    await markSubmissionReviewed(actor, String(formData.get("id") ?? ""), reviewed);
    return {
      ok: true,
      message: reviewed ? "Invio segnato come gestito" : "Invio rimesso tra i nuovi",
    };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/**
 * Assegna a un cliente un invio arrivato da una richiesta generica: il service
 * sposta anche i file ricevuti sotto il cliente, quindi dopo il refresh
 * compaiono nella sua card Allegati.
 */
export async function assignSubmissionToClientAction(
  _prev: ShareActionState,
  formData: FormData,
): Promise<ShareActionState> {
  try {
    const actor = await requireUser();
    await assignSubmissionToClient(actor, String(formData.get("id") ?? ""), {
      clientId: String(formData.get("clientId") ?? ""),
    });
    return { ok: true, message: "Invio assegnato al cliente" };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/**
 * Eliminazione di un invio ricevuto: rilancia come `deleteShareAction`, il
 * chiamante (la conferma del menu di riga) mostra il toast e ricarica.
 */
export async function deleteSubmissionAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await deleteSubmission(actor, String(formData.get("id") ?? ""));
}
