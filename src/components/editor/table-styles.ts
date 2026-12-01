/**
 * Varianti Tailwind per le tabelle (nodi TableKit), condivise tra gli editor
 * (CollabEditor, NoteEditor, RichTextInput, CommentEditor) e la sola lettura
 * (RichContent). Come per mention-styles.ts: file senza import, e l'HTML
 * salvato non porta classi né stile inline (vedi sanitize-config.ts), quindi
 * l'aspetto arriva sempre dal wrapper.
 *
 * `.selectedCell` è la classe che prosemirror-tables mette sulle celle di una
 * selezione multipla: esiste solo dentro l'editor.
 */
export const TABLE_CLASSES =
  "[&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_table]:text-sm [&_th]:border [&_th]:border-border [&_th]:bg-muted [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:align-top [&_th]:font-semibold [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_td]:align-top [&_th_p]:my-0 [&_td_p]:my-0 [&_.selectedCell]:bg-primary/10";
