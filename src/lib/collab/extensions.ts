import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import Mention from "@tiptap/extension-mention";
import { TableKit } from "@tiptap/extension-table";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import Highlight from "@tiptap/extension-highlight";
import type { Extensions } from "@tiptap/core";
import { Callout } from "./callout";
import type { SuggestionOptions } from "@tiptap/suggestion";

/**
 * Estensioni TipTap che definiscono lo schema ProseMirror condiviso.
 *
 * Fonte unica dello schema dei documenti collaborativi: sia il renderer
 * server-side (render.ts, eseguito dal sidecar per produrre l'HTML derivato)
 * sia l'editor client-side DEVONO costruire lo schema a partire da esattamente
 * questo set di estensioni. Se divergono, `generateHTML`/`generateJSON`
 * (o il sync Yjs) trovano nodi non riconosciuti dallo schema e il contenuto
 * viene silenziosamente scartato o corrotto.
 *
 * Estensioni puramente client (Placeholder, Collaboration, CollaborationCaret)
 * NON vanno qui: non alterano lo schema dei nodi, si aggiungono solo
 * nell'editor React (vedi note-editor.tsx).
 *
 * `opts.undoRedo` (default `false`, cioè StarterKit undoRedo DISATTIVO): per
 * un editor Yjs (CollabEditor) la cronologia undo/redo la gestisce
 * l'estensione Collaboration lato client — se restasse attiva anche
 * StarterKit le due si pesterebbero i piedi sulla stessa transazione
 * ProseMirror. Un editor SENZA Collaboration (NoteEditor, sia in
 * `mode="create"` sia come editor di fallback offline — vedi note-editor.tsx)
 * non ha alcuna cronologia alternativa: deve passare `undoRedo: true` per non
 * perdere Ctrl+Z/Ctrl+Y (ProseMirror non ha undo nativo del browser affidabile
 * da solo). Comportamento puramente da plugin, non tocca lo schema (nessun
 * nodo/mark aggiunto o tolto): non rompe il contratto "fonte unica dello
 * schema" descritto sopra.
 *
 * Funzione (non costante): ogni chiamante deve ottenere un array di istanze
 * fresco, perché le estensioni TipTap non sono condivisibili tra più
 * `Schema`/`Editor` contemporaneamente.
 *
 * Nodo Mention (Fase 4, @mention nei campi collaborativi): SEMPRE incluso
 * nello schema, con o senza `opts.mentionSuggestion`. Il nodo (`span
 * data-type="mention" data-id="…"`, vedi @tiptap/extension-mention) è ciò che
 * rende lo schema stabile tra client e proiezione server; la suggestion
 * (popup di ricerca utenti, `render`/`items`, vedi mention-suggestion.tsx) è
 * SOLO comportamento dell'editor client — non tocca lo schema — quindi può
 * mancare senza divergenza: `ydocToHtml`/`seedYDocFromContent` (render.ts,
 * eseguiti server-side, mai in un browser) chiamano questa funzione bare e
 * non montano mai un editor React, ma DEVONO comunque riconoscere il nodo
 * mention già presente in un documento per non scartarlo silenziosamente
 * (`Mention.configure` funziona bene con `suggestion.editor` assente — vedi
 * `@ts-ignore` in @tiptap/extension-mention/src/mention.ts, pensato apposta
 * per l'uso con `generateHTML`/`generateJSON` in ambiente Node — e `getSchema`
 * non istanzia mai i plugin ProseMirror della suggestion, solo nodi/mark).
 * Il fallback `{ char: "@" }` quando `opts.mentionSuggestion` è assente serve
 * solo a dare un `Trigger` valido, mai usato realmente perché niente monta un
 * editor in quel caso.
 *
 * Deploy: app e sidecar condividono questo file (stesso repo, stesso
 * `pnpm-lock.yaml`) e vanno rilasciati insieme — un mismatch di versione tra i
 * due (schema Mention diverso) romperebbe silenziosamente il round-trip
 * HTML↔Yjs descritto sopra.
 */
export function collabExtensions(opts?: {
  mentionSuggestion?: Omit<SuggestionOptions, "editor">;
  undoRedo?: boolean;
}): Extensions {
  return [
    // StarterKit v3 include già bold/italic/underline/strike/code, heading, liste,
    // blockquote, code block, horizontal rule e link (tutti nella allowlist di
    // sanitize-config). `link.openOnClick: false`: dentro l'editor un click su un
    // link non deve navigare via, solo posizionare il cursore.
    // `undoRedo` di StarterKit vuole `Partial<UndoRedoOptions> | false`, non un
    // booleano: `{}` = opzioni di default (abilitato), `false` = disabilitato.
    StarterKit.configure({ undoRedo: opts?.undoRedo ? {} : false, link: { openOnClick: false } }),
    Image.configure({ inline: false, allowBase64: false }),
    Mention.configure({ suggestion: opts?.mentionSuggestion ?? { char: "@" } }),
    // Tabelle (table/tableRow/tableHeader/tableCell). Niente resize delle
    // colonne: produrrebbe `colwidth`/`style` che l'allowlist non ammette e il
    // write-back del sidecar spoglierebbe (larghezze perse al primo salvataggio).
    TableKit.configure({ table: { resizable: false } }),
    // Checklist. Lo stato sta in `li[data-checked]`: l'<input> che TaskItem
    // emette serve solo alla vista e l'allowlist lo toglie (vedi
    // sanitize-config). In sola lettura la spunta non si cambia.
    TaskList,
    TaskItem.configure({ nested: true, onReadOnlyChecked: () => false }),
    // Toggle: <details><summary/><div data-type="detailsContent"/></details>.
    // `persist: false`: aperto/chiuso è stato locale di chi legge, non entra
    // in Yjs né nel DB (con `true` aprire un toggle lo aprirebbe a tutti i
    // collaboratori).
    Details.configure({ persist: false }),
    DetailsSummary,
    DetailsContent,
    Callout,
    // Evidenziatore a un solo colore: `multicolor` userebbe `style` inline,
    // che l'allowlist non ammette (come per le tabelle).
    Highlight.configure({ multicolor: false }),
  ];
}
