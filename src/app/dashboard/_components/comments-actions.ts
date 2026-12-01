"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import { createComment, deleteComment } from "@/modules/comments/comment.service";
import type { CommentData } from "@/modules/comments/comment.types";

export interface CommentState {
  error?: string;
  success?: boolean;
  /** Commento appena creato: la UI lo appende subito, senza aspettare il
   *  round-trip di router.refresh() (che sulle pagine pesanti arriva tardi). */
  comment?: CommentData;
}

export async function addCommentAction(
  _prev: CommentState,
  formData: FormData,
): Promise<CommentState> {
  try {
    const actor = await requireUser();
    const comment = await createComment(actor, {
      entityType: String(formData.get("entityType") ?? ""),
      entityId: String(formData.get("entityId") ?? ""),
      body: String(formData.get("body") ?? ""),
    });
    // Il repository non risolve authorName alla creazione (lo fa solo la
    // list): qui l'autore è l'attore stesso, completiamo noi il dato.
    return { success: true, comment: { ...comment, authorName: actor.name } };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function deleteCommentAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await deleteComment(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: ConfirmDeleteButton fa già router.refresh() al successo.
}
