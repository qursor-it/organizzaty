"use client";

import { useEffect, useRef } from "react";
import { useEditor, EditorContent, type Editor } from "@tiptap/react";
import Placeholder from "@tiptap/extension-placeholder";
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import { collabExtensions } from "@/lib/collab/extensions";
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
import { NoteEditor } from "@/app/dashboard/note/note-editor";
import { cn } from "@/lib/utils";
import {
  useCollabSession,
  useEditingAwareness,
  ConnectingPlaceholder,
  type CollabSession,
} from "@/components/editor/collab-session";
import { EditorPresenceCluster } from "@/components/editor/collab-presence";
import { fetchUserOptions, mentionSuggestion, MENTION_SPAN_CLASSES } from "@/components/editor/mention-suggestion";
import { TONE_FG_CLASS } from "@/lib/status-badge";

/**
 * Istanza modulo-level (non per-editor): stessa istanza di `mentionSuggestion`
 * riusata da ogni editor collaborativo montato — coerente con la cache interna
 * di `fetchUserOptions` (closure di `mentionSuggestion`, un solo fetch della
 * lista utenti per l'intera sessione, non per campo aperto). `useMemo` non
 * servirebbe comunque: `useEditor` ricostruisce l'istanza `Editor` solo se
 * l'array `extensions` cambia identità in modi che sfuggono a React, ma le
 * opzioni della suggestion (items/render) non dipendono da alcun valore
 * reattivo del componente, quindi un modulo-singleton è più semplice di un
 * hook e resta valido per tutta la vita della tab.
 */
const collabMentionSuggestion = mentionSuggestion(fetchUserOptions);

export interface CollabEditorProps {
  docName: string;
  placeholder?: string;
  editable?: boolean;
  className?: string;
  editorClassName?: string;
  minHeightPx?: number;
  fallbackValue?: string;
  fallbackName: string;
  /**
   * Chiamata ad ogni modifica nell'editor di FALLBACK (WS giù) con l'HTML
   * corrente. I contenitori con autosave a FormData costruita a mano (dialog
   * nota/task) DEVONO usarla per includere il campo nel salvataggio: il
   * hidden input del fallback viaggia da solo soltanto dentro un <form>
   * vero — senza questa callback le modifiche offline andrebbero perse
   * (data loss silenziosa a fronte della caption "modifiche salvate").
   */
  onFallbackChange?: (html: string) => void;
  /**
   * Nasconde l'intestazione interna (presenza + stato sync) e la toolbar TipTap
   * di questo componente: usato dall'editor a tutto schermo (Fase 3), che le
   * rende altrove (barra sticky propria sotto titolo/meta, presenza nella top
   * bar). Default `false` = comportamento storico (dialog/RichField), invariato.
   * In modalità fallback (sidecar giù) l'editor "classico" tiene cornice,
   * toolbar propria e avviso offline.
   */
  chromeless?: boolean;
  /**
   * Richiamata con l'istanza TipTap (o `null` allo smontaggio) quando il
   * componente è `chromeless`: permette al chiamante di renderizzare la
   * propria `EditorToolbar` legata a questo editor. Passare una funzione
   * stabile (es. il setter di uno `useState`) — non serve altrimenti.
   */
  onEditorReady?: (editor: Editor | null) => void;
  /** Configurazione per upload immagini inline (paste/drop/bottone toolbar). */
  imageUpload?: ImageUploadConfig;
  /**
   * Sulla riga vuota col cursore mostra "Scrivi / per i comandi" (documento
   * vuoto: resta `placeholder`). Pensato per la pagina nota a tutto schermo;
   * nei campi piccoli sarebbe rumore.
   */
  slashHint?: boolean;
  /**
   * Maniglia dei blocchi (⋮⋮ e "+") a sinistra del blocco sotto il mouse.
   * Serve margine a sinistra: pensata per la pagina nota a tutto schermo.
   */
  blockHandle?: boolean;
}

function FallbackEditor({
  fallbackName,
  fallbackValue,
  placeholder,
  className,
  editorClassName,
  minHeightPx,
  onFallbackChange,
  imageUpload,
  slashHint,
}: Pick<
  CollabEditorProps,
  | "fallbackName"
  | "fallbackValue"
  | "placeholder"
  | "className"
  | "editorClassName"
  | "minHeightPx"
  | "onFallbackChange"
  | "imageUpload"
  | "slashHint"
>) {
  const editor = (
    <NoteEditor
      name={fallbackName}
      defaultValue={fallbackValue}
      placeholder={placeholder}
      className={className}
      editorClassName={editorClassName}
      minHeightPx={minHeightPx}
      onChange={onFallbackChange}
      imageUpload={imageUpload}
      slashHint={slashHint}
    />
  );
  return (
    <div className="flex flex-col gap-1">
      {editor}
      <span className="text-xs text-muted-foreground">
        · offline — modifiche salvate al salvataggio
      </span>
    </div>
  );
}

export function CollabEditor(props: CollabEditorProps) {
  const session = useCollabSession({ docName: props.docName });

  const wrapperClassName = cn(
    "rounded-md border border-input bg-transparent",
    props.className,
  );

  if (session.mode === "fallback") {
    return <FallbackEditor {...props} />;
  }

  if (!session.provider || !session.user) {
    return (
      <ConnectingPlaceholder
        className={wrapperClassName}
        minHeightPx={props.minHeightPx}
      />
    );
  }

  return <CollabEditorInner {...props} session={session} />;
}

function CollabEditorInner({
  placeholder = "Scrivi qui…",
  editable = true,
  className,
  editorClassName,
  minHeightPx,
  fallbackValue,
  chromeless = false,
  onEditorReady,
  imageUpload,
  slashHint = false,
  blockHandle = false,
  session,
}: CollabEditorProps & { session: CollabSession }) {
  const seededRef = useRef(false);
  const fallbackValueRef = useRef(fallbackValue);
  fallbackValueRef.current = fallbackValue;
  const editing = useEditingAwareness(session.provider);
  const ctrlHeld = useCtrlKeyHeld();

  const editor = useEditor({
    extensions: [
      ...collabExtensions({ mentionSuggestion: collabMentionSuggestion }),
      ImageUploadPlugin.configure({ imageUpload }),
      Placeholder.configure({ placeholder: slashHint ? slashHintPlaceholder(placeholder) : placeholder }),
      SlashCommand.configure({ imageUpload }),
      NoteLinkSuggestion.configure({ search: searchNoteLinks }),
      Collaboration.configure({ document: session.ydoc }),
      CollaborationCaret.configure({
        provider: session.provider!,
        user: { name: session.user!.name, color: session.user!.color },
      }),
      CtrlClickLink,
      MarkdownTablePaste,
    ],
    editable,
    immediatelyRender: false,
    onFocus: editing.onFocus,
    onUpdate: editing.onUpdate,
    onBlur: editing.onBlur,
  });

  useEffect(() => {
    if (session.mode !== "collab" || seededRef.current) return;
    seededRef.current = true;
    const fragment = session.ydoc.getXmlFragment("default");
    const seed = fallbackValueRef.current;
    if (fragment.length === 0 && seed && editor && !editor.isDestroyed) {
      editor.commands.setContent(seed, { emitUpdate: false });
    }
  }, [session.mode, session.ydoc, editor]);

  useEffect(() => {
    if (!chromeless) return;
    onEditorReady?.(editor ?? null);
    return () => onEditorReady?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chromeless, editor]);

  const statusLabel = session.synced
    ? "· sincronizzato"
    : session.connection === "connecting"
      ? "· connessione…"
      : "· riconnessione…";

  if (session.mode === "loading") {
    return (
      <ConnectingPlaceholder
        className={cn(
          "rounded-md border border-input bg-transparent",
          className,
        )}
        minHeightPx={minHeightPx}
      />
    );
  }

  return (
    <div
      className={cn(
        chromeless ? undefined : "rounded-md border border-input bg-transparent",
        className,
      )}
    >
      {!chromeless ? (
        <>
          <div className="flex items-center gap-2 rounded-t-md border-b border-input bg-muted/30 px-2 py-1">
            <EditorPresenceCluster provider={session.provider!} />
            <span
              className={cn(
                "ml-auto shrink-0 text-xs text-muted-foreground",
                session.synced && TONE_FG_CLASS.success,
              )}
            >
              {statusLabel}
            </span>
          </div>

          <EditorToolbar editor={editable ? editor : null} imageUpload={imageUpload} />
        </>
      ) : null}

      {editor ? <SelectionBubbleMenu editor={editor} /> : null}
      {editor && blockHandle && editable ? <BlockHandle editor={editor} /> : null}
      <EditorContent
        editor={editor}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget)
            editor?.chain().focus("end").run();
        }}
        style={
          minHeightPx
            ? ({
                "--note-editor-min-h": `${minHeightPx}px`,
              } as React.CSSProperties)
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
          minHeightPx
            ? "[&_.ProseMirror]:min-h-[var(--note-editor-min-h)]"
            : "[&_.ProseMirror]:min-h-52",
          editorClassName,
        )}
      />
    </div>
  );
}
