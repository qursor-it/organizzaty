"use client";

import { useEditorState, type Editor } from "@tiptap/react";
import {
  Bold,
  Code,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Quote,
  Redo,
  Strikethrough,
  Underline,
  Undo,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ImageUploadConfig } from "./image-upload-plugin";
import { toggleLinkWithPrompt } from "./link-prompt";
import { InsertMenu, TableMenu } from "./toolbar-menus";

export function ToolbarBtn({
  onClick,
  active,
  disabled,
  title,
  children,
}: {
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn(
        "flex h-7 w-7 items-center justify-center rounded text-sm transition-colors hover:bg-accent",
        active && "bg-accent text-accent-foreground",
        disabled && "cursor-not-allowed opacity-40",
      )}
    >
      {children}
    </button>
  );
}

function ToolbarDivider() {
  return <div className="mx-1 w-px self-stretch bg-border" />;
}

/**
 * Riga di pulsanti formattazione condivisa tra editor "form" (NoteEditor) ed
 * editor collaborativo (CollabEditor). Espone tutte le capacità dello schema
 * (collabExtensions): titoli H1–H3, grassetto/corsivo/sottolineato/barrato/
 * evidenziato/codice, link, liste, checklist, citazione, toggle, callout, blocco di codice, riga
 * orizzontale, tabella, undo/redo. Tutti i nodi/mark prodotti sono nella
 * allowlist di sanitizzazione (sanitize-config).
 *
 * Oltre alla toolbar restano attive le scorciatoie markdown di StarterKit
 * (`# `→titolo, `- `→lista, `> `→citazione, ``` ```→blocco codice, `**testo**`,
 * ecc.) e le combinazioni Ctrl+B/I/U.
 *
 * `editor` può essere `null` finché TipTap non ha montato l'istanza (SSR/primo
 * render con `immediatelyRender: false`): i pulsanti restano semplicemente
 * disabilitati/non attivi in quella finestra.
 */
export function EditorToolbar({
  editor,
  imageUpload,
}: {
  editor: Editor | null;
  imageUpload?: ImageUploadConfig;
}) {
  // useEditor non ri-renderizza a ogni transazione (default TipTap v3): senza
  // questo selettore il menu Tabella non comparirebbe spostando il cursore
  // dentro una tabella.
  const blocks = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      inTable: e?.isActive("table") ?? false,
      inInsertable: ["details", "callout", "codeBlock"].some((type) => e?.isActive(type) ?? false),
    }),
  }) ?? { inTable: false, inInsertable: false };

  return (
    <div className="flex flex-wrap items-center gap-0.5 border-b border-input p-1">
      <ToolbarBtn
        onClick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()}
        active={editor?.isActive("heading", { level: 1 })}
        title="Titolo 1"
      >
        <Heading1 className="h-4 w-4" />
      </ToolbarBtn>
      <ToolbarBtn
        onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
        active={editor?.isActive("heading", { level: 2 })}
        title="Titolo 2"
      >
        <Heading2 className="h-4 w-4" />
      </ToolbarBtn>
      <ToolbarBtn
        onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}
        active={editor?.isActive("heading", { level: 3 })}
        title="Titolo 3"
      >
        <Heading3 className="h-4 w-4" />
      </ToolbarBtn>

      <ToolbarDivider />

      <ToolbarBtn
        onClick={() => editor?.chain().focus().toggleBold().run()}
        active={editor?.isActive("bold")}
        title="Grassetto (Ctrl+B)"
      >
        <Bold className="h-4 w-4" />
      </ToolbarBtn>
      <ToolbarBtn
        onClick={() => editor?.chain().focus().toggleItalic().run()}
        active={editor?.isActive("italic")}
        title="Corsivo (Ctrl+I)"
      >
        <Italic className="h-4 w-4" />
      </ToolbarBtn>
      <ToolbarBtn
        onClick={() => editor?.chain().focus().toggleUnderline().run()}
        active={editor?.isActive("underline")}
        title="Sottolineato (Ctrl+U)"
      >
        <Underline className="h-4 w-4" />
      </ToolbarBtn>
      <ToolbarBtn
        onClick={() => editor?.chain().focus().toggleStrike().run()}
        active={editor?.isActive("strike")}
        title="Barrato"
      >
        <Strikethrough className="h-4 w-4" />
      </ToolbarBtn>
      <ToolbarBtn
        onClick={() => editor?.chain().focus().toggleHighlight().run()}
        active={editor?.isActive("highlight")}
        title="Evidenzia (Ctrl+Shift+H)"
      >
        <Highlighter className="h-4 w-4" />
      </ToolbarBtn>
      <ToolbarBtn
        onClick={() => editor?.chain().focus().toggleCode().run()}
        active={editor?.isActive("code")}
        title="Codice inline"
      >
        <Code className="h-4 w-4" />
      </ToolbarBtn>
      <ToolbarBtn
        onClick={() => editor && toggleLinkWithPrompt(editor)}
        active={editor?.isActive("link")}
        title="Link"
      >
        <Link2 className="h-4 w-4" />
      </ToolbarBtn>

      <ToolbarDivider />

      <ToolbarBtn
        onClick={() => editor?.chain().focus().toggleBulletList().run()}
        active={editor?.isActive("bulletList")}
        title="Lista puntata"
      >
        <List className="h-4 w-4" />
      </ToolbarBtn>
      <ToolbarBtn
        onClick={() => editor?.chain().focus().toggleOrderedList().run()}
        active={editor?.isActive("orderedList")}
        title="Lista numerata"
      >
        <ListOrdered className="h-4 w-4" />
      </ToolbarBtn>
      <ToolbarBtn
        onClick={() => editor?.chain().focus().toggleTaskList().run()}
        active={editor?.isActive("taskList")}
        title="Checklist"
      >
        <ListChecks className="h-4 w-4" />
      </ToolbarBtn>
      <ToolbarBtn
        onClick={() => editor?.chain().focus().toggleBlockquote().run()}
        active={editor?.isActive("blockquote")}
        title="Citazione"
      >
        <Quote className="h-4 w-4" />
      </ToolbarBtn>

      <ToolbarDivider />

      <InsertMenu editor={editor} imageUpload={imageUpload} inTable={blocks.inTable} active={blocks.inInsertable} />
      {editor && blocks.inTable ? <TableMenu editor={editor} /> : null}

      <ToolbarDivider />

      <ToolbarBtn
        onClick={() => editor?.chain().focus().undo().run()}
        disabled={!editor?.can().undo()}
        title="Annulla (Ctrl+Z)"
      >
        <Undo className="h-4 w-4" />
      </ToolbarBtn>
      <ToolbarBtn
        onClick={() => editor?.chain().focus().redo().run()}
        disabled={!editor?.can().redo()}
        title="Ripristina (Ctrl+Y)"
      >
        <Redo className="h-4 w-4" />
      </ToolbarBtn>
    </div>
  );
}
