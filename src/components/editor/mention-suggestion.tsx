"use client";

import type { CSSProperties } from "react";
import type { MentionNodeAttrs } from "@tiptap/extension-mention";
import { SuggestionPluginKey, type SuggestionOptions } from "@tiptap/suggestion";
import { cn } from "@/lib/utils";
import { initials, userAvatarStyle } from "@/lib/user-color";
import {
  createSuggestionRenderer,
  nextSuggestionIndex,
  normalizeForSearch,
} from "./suggestion-popup";

export { MENTION_SPAN_CLASSES } from "./mention-styles";

/**
 * Fabbrica riusabile della suggestion @mention per qualunque editor Tiptap
 * che monti l'estensione Mention: commenti (Fase 3) e, in seguito, i campi
 * collaborativi (Fase 4). Ciclo di vita, tastiera e posizionamento del popup
 * stanno in suggestion-popup.tsx, condiviso con i menu `/` e `[[`.
 */

export interface MentionUserOption {
  id: string;
  label: string;
}

/**
 * Filtra gli utenti per la query digitata dopo `@`: prima chi ha una parola
 * del nome che INIZIA con la query (il match più utile: "ros" → "Mario
 * Rossi"), poi chi la contiene come sottostringa ovunque nel nome. Query
 * vuota (appena aperto il popup) → lista intera, ordine invariato.
 */
export function filterUserOptions(
  users: MentionUserOption[],
  query: string,
): MentionUserOption[] {
  const q = normalizeForSearch(query.trim());
  if (!q) return users;

  const wordStart: MentionUserOption[] = [];
  const substring: MentionUserOption[] = [];
  for (const user of users) {
    const label = normalizeForSearch(user.label);
    if (label.split(/\s+/).some((word) => word.startsWith(q))) {
      wordStart.push(user);
    } else if (label.includes(q)) {
      substring.push(user);
    }
  }
  return [...wordStart, ...substring];
}

/** Prossimo indice selezionato nella lista con wrap-around (frecce su/giù). */
export const nextMentionIndex = nextSuggestionIndex;

export interface MentionSuggestionListProps {
  items: MentionUserOption[];
  selectedIndex: number;
  onSelect: (item: MentionUserOption) => void;
  /** Posizione assoluta (px) del popover, calcolata dal `clientRect` della suggestion. */
  style: CSSProperties;
}

/**
 * Lista dei suggerimenti (popover verticale). Esportata a parte perché
 * testabile isolatamente con props fittizie (rendering, evidenziazione della
 * selezione, click) senza dover simulare la digitazione `@` dentro Tiptap.
 */
export function MentionSuggestionList({
  items,
  selectedIndex,
  onSelect,
  style,
}: MentionSuggestionListProps) {
  if (items.length === 0) {
    return (
      <div
        style={style}
        className="fixed z-50 min-w-48 rounded-md border bg-popover p-2 text-sm text-muted-foreground shadow-md"
      >
        Nessun utente trovato
      </div>
    );
  }

  return (
    <div
      style={style}
      role="listbox"
      aria-label="Suggerimenti menzione"
      className="fixed z-50 max-h-64 min-w-48 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
    >
      {items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          role="option"
          aria-selected={index === selectedIndex}
          className={cn(
            "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm",
            index === selectedIndex ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
          )}
          // onMouseDown (non onClick): un click nel popup toglierebbe prima il
          // focus dall'editor (blur → onClick arriva troppo tardi, la
          // selezione ProseMirror di destinazione per l'insert è già persa).
          onMouseDown={(event) => {
            event.preventDefault();
            onSelect(item);
          }}
        >
          <span
            style={userAvatarStyle(item.id)}
            className="flex size-6 shrink-0 items-center justify-center rounded-full text-micro font-semibold"
          >
            {initials(item.label)}
          </span>
          <span className="truncate">{item.label}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Costruisce le opzioni della suggestion @mention da passare a
 * `Mention.configure({ suggestion: mentionSuggestion(fetchUsers) })`.
 * `fetchUsers` viene chiamato una sola volta per mount dell'editor (cache in
 * closure): la lista utenti cambia raramente, non serve rifetcharla a ogni
 * `@` digitata.
 */
export function mentionSuggestion(
  fetchUsers: () => Promise<MentionUserOption[]>,
): Omit<SuggestionOptions<MentionUserOption, MentionNodeAttrs>, "editor"> {
  let usersPromise: Promise<MentionUserOption[]> | null = null;
  function loadUsers(): Promise<MentionUserOption[]> {
    if (!usersPromise) usersPromise = fetchUsers();
    return usersPromise;
  }

  return {
    // `SuggestionPluginKey` (esportata da @tiptap/suggestion, il default
    // interno della libreria) invece di generarne una nostra: Mention, se non
    // gli passiamo esplicitamente una `pluginKey`, ne crea una anonima
    // (`new PluginKey()`) e allora `exitSuggestion(view)` — che senza secondo
    // argomento punta proprio a `SuggestionPluginKey` — dispatcherebbe sulla
    // key sbagliata, senza effetto. Impostandola qui non serve costruire una
    // PluginKey a mano (niente dipendenza diretta da @tiptap/pm).
    pluginKey: SuggestionPluginKey,

    items: async ({ query }) => filterUserOptions(await loadUsers(), query),

    render: createSuggestionRenderer<MentionUserOption, MentionNodeAttrs>({
      renderList: (props) => <MentionSuggestionList {...props} />,
    }),
  };
}

/**
 * Utenti attivi per la suggestion @mention (route dedicata, vedi
 * src/app/api/v1/users/options/route.ts). Best-effort: in caso di errore
 * ritorna lista vuota invece di far esplodere l'editor — nel peggiore dei
 * casi l'utente digita `@Nome` senza suggerimenti, non un crash.
 */
export async function fetchUserOptions(): Promise<MentionUserOption[]> {
  try {
    const res = await fetch("/api/v1/users/options");
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: MentionUserOption[] };
    return json.data ?? [];
  } catch {
    return [];
  }
}
