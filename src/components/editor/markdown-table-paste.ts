import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { marked } from "marked";

/** Riga separatrice GFM: `|---|:--:|`, `--- | ---`. Il `|` si verifica a parte. */
const SEPARATOR_ROW = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/**
 * Il testo contiene una tabella GFM (riga di intestazione con `|` seguita da
 * una riga separatrice), fuori dai code fence?
 */
export function containsMarkdownTable(text: string): boolean {
  const lines = text.split(/\r?\n/);
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || i === 0) continue;
    // Senza `|` nel separatore sarebbe un `---` (titolo setext o riga orizzontale).
    if (line.includes("|") && SEPARATOR_ROW.test(line) && lines[i - 1].includes("|")) return true;
  }
  return false;
}

/**
 * Incollare testo semplice che contiene una tabella markdown (tipico da un
 * LLM o da un README) la inserisce come tabella vera invece che come righe di
 * `|`. Il resto del testo incollato viene interpretato come markdown insieme
 * alla tabella. Se il clipboard porta anche HTML (Excel, pagine web) vince il
 * paste nativo, che le tabelle le sa già leggere.
 *
 * Solo comportamento dell'editor client: lo schema dei nodi tabella sta in
 * collabExtensions (src/lib/collab/extensions.ts).
 */
export const MarkdownTablePaste = Extension.create({
  name: "markdownTablePaste",

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey("markdownTablePaste"),
        props: {
          handlePaste(_, event) {
            const data = (event as ClipboardEvent).clipboardData;
            if (!data || data.types.includes("text/html")) return false;
            const text = data.getData("text/plain");
            if (!text || !containsMarkdownTable(text)) return false;
            // Dentro una cella non si annida una tabella: lascia fare al paste nativo.
            if (editor.isActive("table")) return false;

            event.preventDefault();
            let html = marked.parse(text, { async: false, gfm: true, breaks: false });
            // Se il testo finisce con la tabella, il cursore resterebbe nell'ultima
            // cella: un paragrafo vuoto dopo permette di continuare a scrivere sotto.
            if (html.trimEnd().endsWith("</table>")) html += "<p></p>";
            editor.chain().focus().insertContent(html).run();
            return true;
          },
        },
      }),
    ];
  },
});
