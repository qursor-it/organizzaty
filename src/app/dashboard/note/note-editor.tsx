"use client";

import { useEffect, useState } from "react";
import { useEditor, EditorContent, type Editor } from "@tiptap/react";
import Placeholder from "@tiptap/extension-placeholder";
import { collabExtensions } from "@/lib/collab/extensions";
import { cn } from "@/lib/utils";
import { CtrlClickLink } from "@/components/editor/ctrl-click-link";
import { MarkdownTablePaste } from "@/components/editor/markdown-table-paste";
import { SlashCommand, slashHintPlaceholder } from "@/components/editor/slash-command";
import { SelectionBubbleMenu } from "@/components/editor/selection-bubble-menu";
import { BlockHandle } from "@/components/editor/block-handle";
import { NoteLinkSuggestion } from "@/components/editor/note-link-suggestion";
import { searchNoteLinks } from "@/components/editor/note-link-search";
import { useCtrlKeyHeld } from "@/components/editor/use-ctrl-key-held";
import { EditorToolbar } from "@/components/editor/editor-toolbar";
import { TABLE_CLASSES } from "@/components/editor/table-styles";
import { ImageUploadPlugin, type ImageUploadConfig } from "@/components/editor/image-upload-plugin";
import { fetchUserOptions, mentionSuggestion, MENTION_SPAN_CLASSES } from "@/components/editor/mention-suggestion";

/**
 * Istanza modulo-level (non per-editor), stesso principio di
 * collab-editor.tsx: la cache interna di `fetchUserOptions` (closure di
 * `mentionSuggestion`) resta condivisa da ogni NoteEditor montato nella tab
 * (create dialog di note/task/project/..., più l'editor di fallback offline
 * di CollabEditor), un solo fetch della lista utenti invece di uno per form.
 */
const noteMentionSuggestion = mentionSuggestion(fetchUserOptions);

export function NoteEditor({
  name,
  defaultValue = "",
  placeholder = "Scrivi una nota…",
  minHeight = "min-h-52",
  minHeightPx,
  onChange,
  className,
  editorClassName,
  imageUpload,
  slashHint = false,
  chromeless = false,
  onEditorReady,
  blockHandle = false,
}: {
  name: string;
  defaultValue?: string;
  placeholder?: string;
  /** Classe Tailwind per altezza minima (usa solo classi statiche, es. "min-h-52"). */
  minHeight?: string;
  /** Altezza minima in pixel applicata via inline style (sovrascrive minHeight). */
  minHeightPx?: number;
  /** Callback chiamata ad ogni modifica del contenuto (HTML). */
  onChange?: (html: string) => void;
  className?: string;
  editorClassName?: string;
  /** Configurazione per upload immagini inline (paste/drop/bottone toolbar). */
  imageUpload?: ImageUploadConfig;
  /** "Scrivi / per i comandi" sulla riga vuota (vedi CollabEditor). */
  slashHint?: boolean;
  /**
   * Senza cornice né toolbar propria, come CollabEditor `chromeless`: la
   * toolbar la rende chi usa l'editor, che lo riceve da `onEditorReady`.
   */
  chromeless?: boolean;
  onEditorReady?: (editor: Editor | null) => void;
  /** Maniglia dei blocchi (vedi CollabEditor). */
  blockHandle?: boolean;
}) {
  const [content, setContent] = useState(defaultValue);
  const ctrlHeld = useCtrlKeyHeld();

  const editor = useEditor({
    extensions: [
      // Fonte unica dello schema (Fase 4, vedi doc comment di collabExtensions
      // in src/lib/collab/extensions.ts): questo editor "classico" (form
      // submitted, niente Yjs) produce HTML per le stesse colonne che
      // CollabEditor proietta da Yjs — deve riconoscere esattamente gli stessi
      // nodi (incluso Mention) o un contenuto creato qui e poi riaperto in
      // modalità collaborativa verrebbe corrotto/scartato al primo giro. Niente
      // `Collaboration`: `undoRedo: true` riattiva la cronologia undo/redo di
      // StarterKit, altrimenti persa (qui non c'è l'estensione Collaboration
      // che altrimenti la sostituirebbe — vedi collab-editor.tsx).
      ...collabExtensions({ mentionSuggestion: noteMentionSuggestion, undoRedo: true }),
      ImageUploadPlugin.configure({ imageUpload }),
      Placeholder.configure({ placeholder: slashHint ? slashHintPlaceholder(placeholder) : placeholder }),
      SlashCommand.configure({ imageUpload }),
      NoteLinkSuggestion.configure({ search: searchNoteLinks }),
      CtrlClickLink,
      MarkdownTablePaste,
    ],
    content: defaultValue || undefined,
    immediatelyRender: false,
    onUpdate({ editor }) {
      const html = editor.getHTML();
      setContent(html);
      onChange?.(html);
    },
  });

  useEffect(() => {
    if (!chromeless) return;
    onEditorReady?.(editor ?? null);
    return () => onEditorReady?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chromeless, editor]);

  return (
    <div
      className={cn(
        chromeless ? undefined : "rounded-md border border-input bg-transparent",
        className,
      )}
    >
      {chromeless ? null : <EditorToolbar editor={editor} imageUpload={imageUpload} />}

      {editor ? <SelectionBubbleMenu editor={editor} /> : null}
      {editor && blockHandle ? <BlockHandle editor={editor} /> : null}
      <EditorContent
        editor={editor}
        onMouseDown={(e) => {
          // Click ovunque nel riquadro (anche sotto l'ultima riga) porta il
          // focus in fondo al contenuto, invece di non fare nulla se il click
          // cade fuori dall'area effettiva del testo.
          if (e.target === e.currentTarget) editor?.chain().focus("end").run();
        }}
        style={
          minHeightPx
            ? ({ "--note-editor-min-h": `${minHeightPx}px` } as React.CSSProperties)
            : undefined
        }
        className={cn(
          "cursor-text [&_.ProseMirror]:p-3 [&_.ProseMirror]:text-sm [&_.ProseMirror]:focus:outline-none",
          "[&_.ProseMirror_h1]:mb-2 [&_.ProseMirror_h1]:text-lg [&_.ProseMirror_h1]:font-bold",
          "[&_.ProseMirror_h2]:mb-2 [&_.ProseMirror_h2]:text-base [&_.ProseMirror_h2]:font-semibold",
          "[&_.ProseMirror_h3]:mb-1.5 [&_.ProseMirror_h3]:text-sm [&_.ProseMirror_h3]:font-semibold",
          "[&_.ProseMirror_ul]:list-disc [&_.ProseMirror_ul]:pl-5",
          "[&_.ProseMirror_ol]:list-decimal [&_.ProseMirror_ol]:pl-5",
          "[&_.ProseMirror_li]:my-0.5",
          "[&_.ProseMirror_p]:my-1",
          "[&_.ProseMirror_blockquote]:my-1.5 [&_.ProseMirror_blockquote]:border-l-2 [&_.ProseMirror_blockquote]:border-border [&_.ProseMirror_blockquote]:pl-3 [&_.ProseMirror_blockquote]:italic [&_.ProseMirror_blockquote]:text-muted-foreground",
          "[&_.ProseMirror_code]:rounded [&_.ProseMirror_code]:bg-muted [&_.ProseMirror_code]:px-1 [&_.ProseMirror_code]:py-0.5 [&_.ProseMirror_code]:text-xs",
          "[&_.ProseMirror_pre]:my-1.5 [&_.ProseMirror_pre]:overflow-x-auto [&_.ProseMirror_pre]:rounded [&_.ProseMirror_pre]:bg-muted [&_.ProseMirror_pre]:p-2 [&_.ProseMirror_pre]:text-xs",
          "[&_.ProseMirror_pre_code]:bg-transparent [&_.ProseMirror_pre_code]:p-0",
          "[&_.ProseMirror_a]:text-primary [&_.ProseMirror_a]:underline",
          ctrlHeld && "[&_.ProseMirror_a]:cursor-pointer",
          "[&_.ProseMirror_strong]:font-semibold",
          "[&_.ProseMirror_img]:my-2 [&_.ProseMirror_img]:max-w-full [&_.ProseMirror_img]:rounded-md",
          MENTION_SPAN_CLASSES,
          TABLE_CLASSES,
          // Altezza minima applicata direttamente sul nodo contentEditable
          // (non sul wrapper): con solo min-height sul wrapper e h-full sul
          // figlio, la percentuale non si risolve e il ProseMirror resta alto
          // quanto il solo contenuto, lasciando gran parte del riquadro
          // visibile ma non cliccabile.
          minHeightPx
            ? "[&_.ProseMirror]:min-h-[var(--note-editor-min-h)]"
            : `[&_.ProseMirror]:${minHeight}`,
          editorClassName,
        )}
      />

      <input type="hidden" name={name} value={content} />
    </div>
  );
}
