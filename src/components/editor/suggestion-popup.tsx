"use client";

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { PluginKey } from "@tiptap/pm/state";
import { exitSuggestion, type SuggestionOptions, type SuggestionProps } from "@tiptap/suggestion";

/**
 * Infrastruttura comune ai popup testuali dell'editor: `@` (mention), `/`
 * (comandi blocco), `[[` (link a note). Nessuna dipendenza da tippy.js: popup
 * React montato a mano su `document.body` via portal, posizionato dal
 * `clientRect` che il plugin suggestion calcola. Ogni chiamante porta solo la
 * propria lista (markup e voci) e la propria `PluginKey`.
 */

/** Rimuove diacritici e normalizza il case per un match accent-insensitive ("mario" ~ "Màrio"). */
export function normalizeForSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** Prossimo indice selezionato nella lista con wrap-around (frecce su/giù). */
export function nextSuggestionIndex(current: number, length: number, direction: 1 | -1): number {
  if (length <= 0) return 0;
  return (current + direction + length) % length;
}

/** Altezza massima dei popup (`max-h-64`): serve per decidere se aprire sopra. */
export const SUGGESTION_POPUP_MAX_HEIGHT = 256;
const GAP = 4;
const VIEWPORT_MARGIN = 8;

/**
 * Posizione fissa del popup sotto il cursore; sopra, se sotto non ci sta e
 * sopra c'è più spazio (un `/` a fondo pagina non deve finire tagliato).
 * Orizzontalmente resta dentro il viewport.
 */
export function suggestionPopupPosition(
  rect: DOMRect | null | undefined,
  viewport: { width: number; height: number },
  popup: { width: number; maxHeight: number },
): CSSProperties {
  if (!rect) return { position: "fixed", top: 0, left: 0, visibility: "hidden" };
  const left = Math.max(
    VIEWPORT_MARGIN,
    Math.min(rect.left, viewport.width - popup.width - VIEWPORT_MARGIN),
  );
  const spaceBelow = viewport.height - rect.bottom - GAP;
  const spaceAbove = rect.top - GAP;
  if (spaceBelow < popup.maxHeight && spaceAbove > spaceBelow) {
    return { position: "fixed", bottom: viewport.height - rect.top + GAP, left };
  }
  return { position: "fixed", top: rect.bottom + GAP, left };
}

/**
 * Le liste hanno un'altezza massima e scorrono: a ogni render la voce
 * selezionata (`aria-selected`) torna in vista, altrimenti con le frecce la
 * selezione uscirebbe dal riquadro. `contents`: il contenitore serve solo a
 * cercare la voce, non entra nel layout della lista.
 */
function KeepSelectedInView({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current?.querySelector('[role="option"][aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  });
  return (
    <div ref={ref} className="contents">
      {children}
    </div>
  );
}

export interface SuggestionListRenderProps<I> {
  items: I[];
  selectedIndex: number;
  onSelect: (item: I) => void;
  style: CSSProperties;
}

/**
 * `render` di una SuggestionOptions: ciclo di vita del popup (mount/unmount
 * della root React), tastiera (frecce con wrap-around, Invio/Tab, Escape) e
 * posizionamento. `renderList` disegna la lista con lo `style` ricevuto.
 */
export function createSuggestionRenderer<I, P>(opts: {
  /** La stessa key passata a `Suggestion({ pluginKey })`: Escape chiude QUEL plugin. */
  pluginKey?: PluginKey;
  /** Larghezza stimata del popup, per tenerlo dentro il viewport. */
  popupWidth?: number;
  /**
   * Invio/Tab senza risultati: di default il tasto viene consumato (mention:
   * nessun a capo accidentale mentre si cerca un nome). Con `true` il popup si
   * chiude e il tasto passa all'editor (menu `/`: "/xyz" + Invio va a capo).
   */
  passKeysWhenEmpty?: boolean;
  renderList: (props: SuggestionListRenderProps<I>) => ReactNode;
}): NonNullable<Omit<SuggestionOptions<I, P>, "editor">["render"]> {
  return () => {
    let root: Root | null = null;
    let selectedIndex = 0;
    let currentItems: I[] = [];
    let currentCommand: (item: P) => void = () => {};
    let currentClientRect: (() => DOMRect | null) | null | undefined = null;

    function renderList() {
      if (!root) return;
      const style = suggestionPopupPosition(
        currentClientRect?.(),
        { width: window.innerWidth, height: window.innerHeight },
        { width: opts.popupWidth ?? 192, maxHeight: SUGGESTION_POPUP_MAX_HEIGHT },
      );
      root.render(
        createPortal(
          <KeepSelectedInView>
            {opts.renderList({
              items: currentItems,
              selectedIndex,
              // Gli item del popup SONO gli attributi del comando (mention: {id,
              // label}; slash: la voce stessa): il cast unifica I e P.
              onSelect: (item) => currentCommand(item as unknown as P),
              style,
            })}
          </KeepSelectedInView>,
          document.body,
        ),
      );
    }

    function sync(props: SuggestionProps<I, P>) {
      currentItems = props.items;
      currentCommand = props.command;
      currentClientRect = props.clientRect;
    }

    return {
      onStart: (props: SuggestionProps<I, P>) => {
        sync(props);
        selectedIndex = 0;
        // Container mai inserito nel DOM: il contenuto vero raggiunge
        // document.body via createPortal, il container resta solo l'ancora
        // di reconciliation di React per questo root.
        root = createRoot(document.createElement("div"));
        renderList();
      },

      onUpdate: (props: SuggestionProps<I, P>) => {
        sync(props);
        if (selectedIndex >= currentItems.length) selectedIndex = 0;
        renderList();
      },

      onKeyDown: ({ view, event }) => {
        if (event.key === "Escape") {
          // Chiude il plugin ProseMirror, non solo il popup React: altrimenti
          // lo stato "suggestion attiva" resterebbe vero e Invio
          // continuerebbe a selezionare col popup nascosto. Senza key,
          // exitSuggestion punta a SuggestionPluginKey (quella delle mention).
          exitSuggestion(view, opts.pluginKey);
          // Difensivo: azzera anche lo stato locale, così un Invio che
          // arrivasse comunque qui dopo l'Escape non usa dati stantii.
          currentItems = [];
          currentCommand = () => {};
          return true;
        }
        if (event.key === "ArrowDown") {
          selectedIndex = nextSuggestionIndex(selectedIndex, currentItems.length, 1);
          renderList();
          return true;
        }
        if (event.key === "ArrowUp") {
          selectedIndex = nextSuggestionIndex(selectedIndex, currentItems.length, -1);
          renderList();
          return true;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          if (opts.passKeysWhenEmpty && currentItems.length === 0) {
            exitSuggestion(view, opts.pluginKey);
            return false;
          }
          const item = currentItems[selectedIndex];
          if (item) currentCommand(item as unknown as P);
          return true;
        }
        return false;
      },

      onExit: () => {
        root?.unmount();
        root = null;
      },
    };
  };
}
