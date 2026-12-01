"use client";

import { useEffect, useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { RichContent } from "@/components/editor/rich-content";
import { formatRome } from "@/lib/datetime";
import type { CommentData, CommentEntityType } from "@/modules/comments/comment.types";
import { CommentEditor } from "./comment-editor";
import { ConfirmDeleteButton } from "./confirm-delete-button";
import {
  addCommentAction,
  deleteCommentAction,
  type CommentState,
} from "./comments-actions";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

export function CommentsSection({
  entityType,
  entityId,
  path,
  comments,
  currentUserId,
  canDeleteAny,
  canComment = true,
  onChanged,
}: {
  entityType: CommentEntityType;
  entityId: string;
  path: string;
  comments: CommentData[];
  currentUserId: string;
  canDeleteAny: boolean;
  /** Falso con la sola lettura: il form per scrivere non compare. Default vero. */
  canComment?: boolean;
  /**
   * Richiamata dopo ogni modifica riuscita. La usa il modal della kanban, i
   * cui dati vivono in stato client: senza, il conteggio in testa alla
   * sezione resterebbe quello caricato all'apertura.
   */
  onChanged?: () => void;
}) {
  const [state, action, pending] = useFormAction(
    addCommentAction,
    {} as CommentState,
  );
  const [body, setBody] = useState("");
  // L'editor Tiptap non si svuota da solo con un cambio di prop (a differenza
  // della vecchia Textarea controllata): dopo un submit riuscito lo
  // rimontiamo cambiando `key`, un reset pulito invece di uno stato interno
  // da sincronizzare dall'esterno.
  const [editorKey, setEditorKey] = useState(0);
  // Lista locale: parte dalle prop e si riallinea a ogni refresh del server;
  // al successo del submit il commento creato viene appeso subito, senza
  // aspettare il round-trip di router.refresh() (pattern subtasks-panel).
  const [items, setItems] = useState(comments);
  useEffect(() => {
    setItems(comments);
  }, [comments]);

  function deleteCommentWithPath(formData: FormData) {
    formData.set("path", path);
    return deleteCommentAction(formData);
  }

  // Dipende da `state` (nuovo oggetto a ogni dispatch), non da `state.success`:
  // col booleano un secondo submit riuscito (true → true) non rieseguirebbe
  // l'effect e l'editor resterebbe pieno.
  useEffect(() => {
    if (!state.success) return;
    setBody("");
    setEditorKey((k) => k + 1);
    const created = state.comment;
    if (created) {
      setItems((prev) =>
        prev.some((c) => c.id === created.id) ? prev : [...prev, created],
      );
    }
    onChanged?.();
  }, [state, onChanged]);

  // Se l'URL punta a un commento (link da una notifica mention/task_comment,
  // #comment-<id>), scrolla fino a lì al mount.
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash.startsWith("#comment-")) return;
    document.getElementById(hash.slice(1))?.scrollIntoView({ block: "center" });
  }, []);

  return (
    <div className="space-y-4">
      {canComment ? (
      <form action={action} className="space-y-2">
        <input type="hidden" name="entityType" value={entityType} />
        <input type="hidden" name="entityId" value={entityId} />
        <input type="hidden" name="path" value={path} />
        <CommentEditor
          key={editorKey}
          name="body"
          placeholder="Scrivi un commento…"
          onChange={setBody}
        />
        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" disabled={pending || !body.trim()}>
            {pending ? "Invio…" : "Commenta"}
          </Button>
          {state.error ? (
            <span className="text-sm text-destructive">{state.error}</span>
          ) : null}
        </div>
      </form>
      ) : null}

      <div className="space-y-3">
        {items.length === 0 ? (
          <EmptyState title="Nessun commento" />
        ) : (
          items.map((c) => {
            const canDelete = canDeleteAny || c.authorId === currentUserId;
            // Commenti legacy (plain text, pre-Fase 3) restano whitespace-pre-wrap
            // identici a oggi; solo il corpo HTML (nuovo CommentEditor) passa da
            // RichContent, che lo sanitizza di nuovo lato client come catch-all.
            const isHtml = c.body.trimStart().startsWith("<");
            return (
              <div key={c.id} id={`comment-${c.id}`} className="rounded-lg border p-3">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">
                    {c.authorName ?? "—"}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                      {formatRome(c.createdAt, {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    {canDelete ? (
                      <ConfirmDeleteButton
                        id={c.id}
                        action={deleteCommentWithPath}
                        title="Eliminare il commento?"
                        description="Il commento verrà eliminato definitivamente."
                        success="Commento eliminato"
                        onSuccess={onChanged}
                        trigger={
                          <button
                            type="button"
                            className="text-xs text-muted-foreground hover:text-destructive"
                          >
                            Elimina
                          </button>
                        }
                      />
                    ) : null}
                  </div>
                </div>
                {isHtml ? (
                  <RichContent content={c.body} />
                ) : (
                  <p className="whitespace-pre-wrap text-sm">{c.body}</p>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
