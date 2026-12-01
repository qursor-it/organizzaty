"use client";

import type { CSSProperties } from "react";
import { Extension } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion from "@tiptap/suggestion";
import { BookOpen, FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import type { NoteLinkOption } from "@/modules/notes/note.types";
import { createSuggestionRenderer } from "./suggestion-popup";

/** Key propria: `@` usa SuggestionPluginKey, `/` SlashCommandPluginKey. */
export const NoteLinkPluginKey = new PluginKey("noteLink");

export type NoteLinkSearch = (query: string) => Promise<NoteLinkOption[]>;

/** Percorso della nota: lo stesso che apre la pagina a tutto schermo. */
export function noteHref(id: string): string {
  return `/dashboard/note/${id}`;
}

export function noteLinkLabel(option: NoteLinkOption): string {
  return option.title?.trim() || "Senza titolo";
}

/**
 * Una ricerca per ogni pausa di digitazione, non una per tasto. Le chiamate
 * superate si risolvono col risultato dell'ultima: il popup mostra sempre la
 * query più recente.
 */
export function debounceSearch(search: NoteLinkSearch, ms: number): NoteLinkSearch {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiting: ((items: NoteLinkOption[]) => void)[] = [];
  return (query) =>
    new Promise((resolve) => {
      clearTimeout(timer);
      waiting.push(resolve);
      timer = setTimeout(async () => {
        const resolvers = waiting;
        waiting = [];
        const items = await search(query).catch(() => []);
        for (const done of resolvers) done(items);
      }, ms);
    });
}

export interface NoteLinkListProps {
  items: NoteLinkOption[];
  selectedIndex: number;
  onSelect: (item: NoteLinkOption) => void;
  style: CSSProperties;
}

export function NoteLinkList({ items, selectedIndex, onSelect, style }: NoteLinkListProps) {
  if (items.length === 0) {
    return (
      <div
        style={style}
        className="fixed z-50 w-72 rounded-md border bg-popover p-2 text-sm text-muted-foreground shadow-md"
      >
        Nessuna nota trovata
      </div>
    );
  }
  return (
    <div
      style={style}
      role="listbox"
      aria-label="Collega una nota"
      className="fixed z-50 max-h-64 w-72 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
    >
      {items.map((item, index) => {
        const Icon = item.kind === "KNOWLEDGE" ? BookOpen : FileText;
        return (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={index === selectedIndex}
            className={cn(
              "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm",
              index === selectedIndex ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
            )}
            // onMouseDown: il click toglierebbe il focus all'editor prima dell'inserimento.
            onMouseDown={(event) => {
              event.preventDefault();
              onSelect(item);
            }}
          >
            <Icon className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{noteLinkLabel(item)}</span>
            {item.kind === "KNOWLEDGE" ? (
              <span className="shrink-0 text-xs text-muted-foreground">KB</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * `[[` → cerca una nota per titolo e inserisce un link normale alla sua
 * pagina, con il titolo come testo. Nessun nodo nuovo nello schema: il link
 * c'è già (StarterKit), passa l'allowlist e funziona anche in sola lettura.
 * Se la nota viene rinominata il testo resta quello di prima, come per un
 * link qualsiasi. Chi apre il link senza poter vedere la nota trova la
 * pagina "non trovata".
 *
 * Senza `search` l'estensione non monta niente (editor che non devono
 * linkare note, es. i documenti dei preventivi, che vanno ai clienti).
 */
export const NoteLinkSuggestion = Extension.create<{ search: NoteLinkSearch | undefined }>({
  name: "noteLinkSuggestion",

  addOptions() {
    return { search: undefined };
  },

  addProseMirrorPlugins() {
    const search = this.options.search;
    if (!search) return [];
    const find = debounceSearch(search, 150);
    return [
      Suggestion<NoteLinkOption, NoteLinkOption>({
        editor: this.editor,
        pluginKey: NoteLinkPluginKey,
        char: "[[",
        // I titoli hanno spazi: la ricerca continua finché non si sceglie o
        // si chiude con Escape.
        allowSpaces: true,
        allow: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.parent.type.spec.code) return false;
          return !$from.marks().some((mark) => mark.type.name === "code");
        },
        items: ({ query }) => find(query),
        command: ({ editor, range, props }) => {
          editor
            .chain()
            .focus()
            .insertContentAt(range, [
              { type: "text", text: noteLinkLabel(props), marks: [{ type: "link", attrs: { href: noteHref(props.id) } }] },
              { type: "text", text: " " },
            ])
            .run();
        },
        render: createSuggestionRenderer<NoteLinkOption, NoteLinkOption>({
          pluginKey: NoteLinkPluginKey,
          popupWidth: 288,
          passKeysWhenEmpty: true,
          renderList: (props) => <NoteLinkList {...props} />,
        }),
      }),
    ];
  },
});
