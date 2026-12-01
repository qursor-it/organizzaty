"use client";

import type { CSSProperties } from "react";
import { Extension } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion from "@tiptap/suggestion";
import { cn } from "@/lib/utils";
import type { ImageUploadConfig } from "./image-upload-plugin";
import { filterSlashItems, SLASH_ITEMS, type SlashItem } from "./slash-items";
import { createSuggestionRenderer } from "./suggestion-popup";

/** Testo sulla riga vuota col cursore, negli editor con `slashHint`. */
export const SLASH_HINT = "Scrivi / per i comandi";

/**
 * Funzione `placeholder` per l'estensione Placeholder: documento vuoto →
 * il placeholder abituale; altrimenti, su un paragrafo vuoto (Placeholder
 * lo mostra solo sulla riga col cursore) → il suggerimento del menu `/`.
 */
export function slashHintPlaceholder(docPlaceholder: string) {
  return ({ editor, node }: { editor: { isEmpty: boolean }; node: { type: { name: string } } }) => {
    if (editor.isEmpty) return docPlaceholder;
    return node.type.name === "paragraph" ? SLASH_HINT : "";
  };
}

/** Key propria: `@` usa SuggestionPluginKey, `[[` avrà la sua. */
export const SlashCommandPluginKey = new PluginKey("slashCommand");

const POPUP_WIDTH = 256;

export interface SlashCommandListProps {
  items: SlashItem[];
  selectedIndex: number;
  onSelect: (item: SlashItem) => void;
  style: CSSProperties;
}

/**
 * Lista del menu `/`: icona, titolo e suggerimento. Le intestazioni di gruppo
 * compaiono solo quando la lista segue l'ordine del catalogo: filtrando,
 * l'ordine può diventare per pertinenza e i gruppi si mescolerebbero.
 */
export function SlashCommandList({ items, selectedIndex, onSelect, style }: SlashCommandListProps) {
  if (items.length === 0) {
    return (
      <div
        style={style}
        className="fixed z-50 w-64 rounded-md border bg-popover p-2 text-sm text-muted-foreground shadow-md"
      >
        Nessun comando
      </div>
    );
  }

  const order = items.map((item) => SLASH_ITEMS.indexOf(item));
  const showGroups = order.every((pos, i) => i === 0 || pos > order[i - 1]);
  return (
    <div
      style={style}
      role="listbox"
      aria-label="Comandi"
      className="fixed z-50 max-h-64 w-64 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
    >
      {items.map((item, index) => {
        const Icon = item.icon;
        const newGroup = showGroups && (index === 0 || items[index - 1].group !== item.group);
        return (
          <div key={item.id}>
            {newGroup ? (
              <div className="px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">{item.group}</div>
            ) : null}
            <button
              type="button"
              role="option"
              aria-selected={index === selectedIndex}
              className={cn(
                "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm",
                index === selectedIndex ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
              )}
              // onMouseDown (non onClick): il click toglierebbe prima il focus
              // all'editor e la posizione dove inserire il blocco andrebbe persa.
              onMouseDown={(event) => {
                event.preventDefault();
                onSelect(item);
              }}
            >
              <span className="flex size-7 shrink-0 items-center justify-center rounded border bg-background">
                <Icon className="size-4" />
              </span>
              <span className="min-w-0">
                <span className="block truncate">{item.title}</span>
                {item.hint ? (
                  <span className="block truncate text-xs text-muted-foreground">{item.hint}</span>
                ) : null}
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Menu `/` per inserire blocchi. Solo comportamento dell'editor client: non
 * aggiunge nodi allo schema (quelli stanno in collabExtensions).
 *
 * Si apre con `/` a inizio riga o dopo uno spazio (default `allowedPrefixes`
 * di Suggestion), quindi URL e percorsi come `a/b` non lo attivano. Mai
 * dentro un blocco di codice o su testo con mark `code`.
 */
export const SlashCommand = Extension.create<{ imageUpload: ImageUploadConfig | undefined }>({
  name: "slashCommand",

  addOptions() {
    return { imageUpload: undefined };
  },

  addProseMirrorPlugins() {
    const ctx = { imageUpload: this.options.imageUpload };
    return [
      Suggestion<SlashItem, SlashItem>({
        editor: this.editor,
        pluginKey: SlashCommandPluginKey,
        char: "/",
        allow: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.parent.type.spec.code) return false;
          return !$from.marks().some((mark) => mark.type.name === "code");
        },
        items: ({ query }) => filterSlashItems(SLASH_ITEMS, query, ctx),
        command: ({ editor, range, props }) => {
          editor.chain().focus().deleteRange(range).run();
          props.run(editor, ctx);
        },
        render: createSuggestionRenderer<SlashItem, SlashItem>({
          pluginKey: SlashCommandPluginKey,
          popupWidth: POPUP_WIDTH,
          passKeysWhenEmpty: true,
          renderList: (props) => <SlashCommandList {...props} />,
        }),
      }),
    ];
  },
});
