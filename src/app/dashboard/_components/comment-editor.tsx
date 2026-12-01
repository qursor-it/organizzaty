"use client";

import { useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import type { Extensions } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import Mention from "@tiptap/extension-mention";
import { TableKit } from "@tiptap/extension-table";
import { cn } from "@/lib/utils";
import { MarkdownTablePaste } from "@/components/editor/markdown-table-paste";
import { MENTION_SPAN_CLASSES } from "@/components/editor/mention-styles";
import { TABLE_CLASSES } from "@/components/editor/table-styles";
import { fetchUserOptions, mentionSuggestion } from "@/components/editor/mention-suggestion";

/**
 * Estensioni dell'editor commenti: stesso StarterKit di NoteEditor
 * (src/app/dashboard/note/note-editor.tsx, `link: { openOnClick: false }`) +
 * Placeholder + Mention. Funzione a parte (non solo inline in useEditor)
 * apposta: testabile con `generateHTML` (@tiptap/html/server, stesso
 * approccio usato dal sidecar in src/lib/collab/render.ts) senza montare un
 * editor React/jsdom — vedi comment-editor.test.ts, che verifica che questa
 * identica configurazione produca lo span mention atteso.
 */
export function commentEditorExtensions(placeholder: string): Extensions {
  return [
    StarterKit.configure({ link: { openOnClick: false } }),
    Placeholder.configure({ placeholder }),
    Mention.configure({
      HTMLAttributes: {},
      suggestion: mentionSuggestion(fetchUserOptions),
    }),
    // Niente toolbar qui: una tabella entra incollandola in markdown.
    TableKit.configure({ table: { resizable: false } }),
    MarkdownTablePaste,
  ];
}

/**
 * Mini-Tiptap per i commenti: stesso contratto col form di NoteEditor
 * (hidden input HTML), ma compatto — niente toolbar, altezza tipo textarea —
 * più l'estensione Mention per @menzionare (vedi commentEditorExtensions).
 *
 * Reset dopo submit: NON esposto come metodo su questo componente (un editor
 * Tiptap non si "svuota" bene da un cambio di prop mentre l'utente potrebbe
 * starci ancora scrivendo sopra in una race). Il chiamante (comments-section)
 * lo rimonta cambiando `key` dopo un submit riuscito — stesso principio del
 * resetSignal descritto nel piano, con un remount pulito al posto di uno
 * stato interno da sincronizzare dall'esterno.
 */
export function CommentEditor({
  name,
  defaultValue = "",
  placeholder = "Scrivi un commento…",
  onChange,
  className,
}: {
  name: string;
  defaultValue?: string;
  placeholder?: string;
  /** Chiamata ad ogni modifica con l'HTML corrente ("" quando l'editor è vuoto). */
  onChange?: (html: string) => void;
  className?: string;
}) {
  const [content, setContent] = useState(defaultValue);

  const editor = useEditor({
    extensions: commentEditorExtensions(placeholder),
    content: defaultValue || undefined,
    immediatelyRender: false,
    onUpdate({ editor }) {
      // Stringa vuota (non "<p></p>") quando l'editor è vuoto: fa scattare
      // `required`/la validazione Zod lato server come una Textarea vuota.
      const html = editor.isEmpty ? "" : editor.getHTML();
      setContent(html);
      onChange?.(html);
    },
  });

  return (
    <div className={cn("rounded-md border border-input bg-transparent", className)}>
      <EditorContent
        editor={editor}
        onMouseDown={(e) => {
          // Click nell'area sotto l'ultima riga → focus in fondo (stesso
          // comportamento di NoteEditor), invece di non fare nulla.
          if (e.target === e.currentTarget) editor?.chain().focus("end").run();
        }}
        className={cn(
          "cursor-text [&_.ProseMirror]:min-h-16 [&_.ProseMirror]:px-3 [&_.ProseMirror]:py-2 [&_.ProseMirror]:text-sm [&_.ProseMirror]:focus:outline-none",
          "[&_.ProseMirror_p]:my-0.5",
          "[&_.ProseMirror_a]:text-primary [&_.ProseMirror_a]:underline",
          "[&_.ProseMirror_strong]:font-semibold",
          MENTION_SPAN_CLASSES,
          TABLE_CLASSES,
        )}
      />
      <input type="hidden" name={name} value={content} />
    </div>
  );
}
