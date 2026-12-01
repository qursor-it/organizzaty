"use client";

import { useState } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { NodeSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { Bold, ChevronDown, Code, Highlighter, Italic, Link2, Strikethrough, Underline } from "lucide-react";
import { cn } from "@/lib/utils";
import { ToolbarBtn } from "./editor-toolbar";
import { toggleLinkWithPrompt } from "./link-prompt";
import { currentTurnInto, TURN_INTO_OPTIONS } from "./turn-into";

/**
 * Menu di formattazione sulla selezione (stile Notion), accanto alla toolbar
 * fissa che resta. Compare solo su una selezione di testo non vuota: non su
 * un'immagine selezionata, non su celle di tabella, non nel codice.
 *
 * Il focus resta SEMPRE nell'editor: `mousedown` + preventDefault sull'intero
 * menu. Per questo "Trasforma in…" è un pannello interno e non un
 * DropdownMenu Radix: il suo portal prenderebbe il focus, l'editor andrebbe
 * in blur e il bubble menu si chiuderebbe portandosi via il dropdown.
 */
export function SelectionBubbleMenu({ editor }: { editor: Editor }) {
  const [turnIntoOpen, setTurnIntoOpen] = useState(false);

  // useEditor non ri-renderizza a ogni transazione: lo stato dei pulsanti
  // arriva da qui.
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      highlight: e.isActive("highlight"),
      code: e.isActive("code"),
      link: e.isActive("link"),
      block: currentTurnInto(e)?.label ?? "Testo",
    }),
  });

  return (
    <BubbleMenu
      editor={editor}
      // Sopra la toolbar sticky della pagina nota (z-10), come i popup di `/`.
      className="z-50"
      options={{ placement: "top", offset: 8, flip: true, shift: { padding: 8 }, onHide: () => setTurnIntoOpen(false) }}
      shouldShow={({ editor: e, view, state: s, element }) => {
        if (!e.isEditable || s.selection.empty) return false;
        if (s.selection instanceof NodeSelection || s.selection instanceof CellSelection) return false;
        if (e.isActive("codeBlock")) return false;
        const text = s.doc.textBetween(s.selection.from, s.selection.to, " ");
        if (!text.trim()) return false;
        return view.hasFocus() || element.contains(document.activeElement);
      }}
    >
      <div
        role="toolbar"
        aria-label="Formattazione selezione"
        className="relative flex items-center gap-0.5 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        onMouseDown={(event) => event.preventDefault()}
      >
        <button
          type="button"
          className="flex h-7 items-center gap-1 rounded px-2 text-sm hover:bg-accent"
          aria-expanded={turnIntoOpen}
          onClick={() => setTurnIntoOpen((open) => !open)}
        >
          {state.block}
          <ChevronDown className="size-3.5 opacity-60" />
        </button>
        <div className="mx-0.5 h-5 w-px bg-border" />
        <ToolbarBtn onClick={() => editor.chain().focus().toggleBold().run()} active={state.bold} title="Grassetto (Ctrl+B)">
          <Bold className="h-4 w-4" />
        </ToolbarBtn>
        <ToolbarBtn onClick={() => editor.chain().focus().toggleItalic().run()} active={state.italic} title="Corsivo (Ctrl+I)">
          <Italic className="h-4 w-4" />
        </ToolbarBtn>
        <ToolbarBtn onClick={() => editor.chain().focus().toggleUnderline().run()} active={state.underline} title="Sottolineato (Ctrl+U)">
          <Underline className="h-4 w-4" />
        </ToolbarBtn>
        <ToolbarBtn onClick={() => editor.chain().focus().toggleStrike().run()} active={state.strike} title="Barrato">
          <Strikethrough className="h-4 w-4" />
        </ToolbarBtn>
        <ToolbarBtn onClick={() => editor.chain().focus().toggleHighlight().run()} active={state.highlight} title="Evidenzia (Ctrl+Shift+H)">
          <Highlighter className="h-4 w-4" />
        </ToolbarBtn>
        <ToolbarBtn onClick={() => editor.chain().focus().toggleCode().run()} active={state.code} title="Codice inline">
          <Code className="h-4 w-4" />
        </ToolbarBtn>
        <ToolbarBtn onClick={() => toggleLinkWithPrompt(editor)} active={state.link} title="Link">
          <Link2 className="h-4 w-4" />
        </ToolbarBtn>

        {turnIntoOpen ? (
          <div
            role="menu"
            aria-label="Trasforma in"
            className="absolute top-full left-0 mt-1 w-52 rounded-md border bg-popover p-1 shadow-md"
          >
            {TURN_INTO_OPTIONS.map((option) => {
              const Icon = option.icon;
              const active = option.label === state.block;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="menuitem"
                  className={cn(
                    "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent",
                    active && "bg-accent text-accent-foreground",
                  )}
                  onClick={() => {
                    option.run(editor);
                    setTurnIntoOpen(false);
                  }}
                >
                  <Icon className="size-4" />
                  {option.label}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    </BubbleMenu>
  );
}
