"use client";

import { useEffect } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import Placeholder from "@tiptap/extension-placeholder";
import { collabExtensions } from "@/lib/collab/extensions";
import { cn } from "@/lib/utils";
import { EditorToolbar } from "@/components/editor/editor-toolbar";
import { MarkdownTablePaste } from "@/components/editor/markdown-table-paste";
import { SlashCommand } from "@/components/editor/slash-command";
import { SelectionBubbleMenu } from "@/components/editor/selection-bubble-menu";
import { TABLE_CLASSES } from "@/components/editor/table-styles";

/**
 * Campo rich-text CONTROLLATO: `value` entra come HTML, `onChange(html)` esce
 * a ogni modifica.
 *
 * Differenza con `NoteEditor`, che resta il campo dei form classici: quello è
 * NON controllato (parte da `defaultValue` e pubblica il contenuto in un
 * `<input type="hidden">` per il submit). L'editor del preventivo non ha un
 * submit: tiene tutto il documento in un unico stato React, lo autosalva e
 * dallo stesso stato ricostruisce l'anteprima — gli serve un campo che accetti
 * il valore dall'esterno.
 *
 * Niente Yjs/Hocuspocus qui: il documento preventivo non è collaborativo in
 * tempo reale (lo sono solo `notes`/`terms`, che l'editor non tocca).
 * `collabExtensions` resta comunque la fonte unica dello schema, così l'HTML
 * prodotto qui è lo stesso che gli altri editor sanno rileggere ed è coperto
 * dalla stessa allowlist di sanitizzazione.
 */
export function RichTextInput({
  value,
  onChange,
  placeholder = "Scrivi…",
  minHeightPx = 140,
  ariaLabel,
  editable = true,
  className,
}: {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  minHeightPx?: number;
  ariaLabel?: string;
  /** `false` per la sola lettura (permesso di modifica assente). */
  editable?: boolean;
  className?: string;
}) {
  const editor = useEditor({
    editable,
    // `undoRedo: true`: senza l'estensione Collaboration la cronologia di
    // StarterKit va riattivata a mano (vedi collabExtensions).
    extensions: [
      ...collabExtensions({ undoRedo: true }),
      Placeholder.configure({ placeholder }),
      MarkdownTablePaste,
      SlashCommand,
    ],
    content: value || undefined,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        // L'area modificabile è un <div contenteditable>, che di per sé non ha
        // ruolo: senza questo un lettore di schermo lo annuncia come testo
        // qualunque invece che come campo di modifica (e non lo trova fra i
        // moduli della pagina).
        role: "textbox",
        "aria-multiline": "true",
        ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
      },
    },
    onUpdate({ editor }) {
      // Documento vuoto → stringa vuota, non "<p></p>": altrimenti il campo
      // risulterebbe "pieno" e il documento stamperebbe un paragrafo fantasma.
      onChange(editor.isEmpty ? "" : editor.getHTML());
    },
  });

  // Riallineamento quando il valore cambia da fuori (ricarica del documento,
  // reset). Il confronto con l'HTML corrente evita il ciclo infinito: durante
  // la digitazione `value` è già ciò che l'editor contiene.
  useEffect(() => {
    if (!editor) return;
    const current = editor.isEmpty ? "" : editor.getHTML();
    if (value === current) return;
    editor.commands.setContent(value || "", { emitUpdate: false });
  }, [editor, value]);

  // `editable` è un'opzione dell'istanza, non una prop reattiva: va riapplicata
  // se il permesso cambia sotto i piedi (refresh del server component).
  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  return (
    <div className={cn("rounded-md border border-input bg-transparent", className)}>
      {editable ? <EditorToolbar editor={editor} /> : null}
      {editor ? <SelectionBubbleMenu editor={editor} /> : null}
      <EditorContent
        editor={editor}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) editor?.chain().focus("end").run();
        }}
        style={{ "--rich-input-min-h": `${minHeightPx}px` } as React.CSSProperties}
        className={cn(
          "cursor-text [&_.ProseMirror]:p-3 [&_.ProseMirror]:text-sm [&_.ProseMirror]:focus:outline-none",
          "[&_.ProseMirror]:min-h-[var(--rich-input-min-h)]",
          "[&_.ProseMirror_h1]:mb-2 [&_.ProseMirror_h1]:text-lg [&_.ProseMirror_h1]:font-bold",
          "[&_.ProseMirror_h2]:mb-2 [&_.ProseMirror_h2]:text-base [&_.ProseMirror_h2]:font-semibold",
          "[&_.ProseMirror_h3]:mb-1.5 [&_.ProseMirror_h3]:text-sm [&_.ProseMirror_h3]:font-semibold",
          "[&_.ProseMirror_ul]:list-disc [&_.ProseMirror_ul]:pl-5",
          "[&_.ProseMirror_ol]:list-decimal [&_.ProseMirror_ol]:pl-5",
          "[&_.ProseMirror_li]:my-0.5",
          "[&_.ProseMirror_p]:my-1",
          "[&_.ProseMirror_blockquote]:my-1.5 [&_.ProseMirror_blockquote]:border-l-2 [&_.ProseMirror_blockquote]:border-border [&_.ProseMirror_blockquote]:pl-3 [&_.ProseMirror_blockquote]:italic [&_.ProseMirror_blockquote]:text-muted-foreground",
          "[&_.ProseMirror_code]:rounded [&_.ProseMirror_code]:bg-muted [&_.ProseMirror_code]:px-1 [&_.ProseMirror_code]:py-0.5 [&_.ProseMirror_code]:text-xs",
          "[&_.ProseMirror_a]:text-primary [&_.ProseMirror_a]:underline",
          "[&_.ProseMirror_strong]:font-semibold",
          TABLE_CLASSES,
        )}
      />
    </div>
  );
}
