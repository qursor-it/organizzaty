import { generateHTML, generateJSON } from "@tiptap/html/server";
import { Marked, type Token, type Tokens } from "marked";
import sanitizeHtml from "sanitize-html";
import type { CalloutVariant } from "./callout";
import { collabExtensions } from "./extensions";
import { ALLOWED_ATTR, ALLOWED_SCHEMES, ALLOWED_TAGS } from "./sanitize-config";

/**
 * Conversione markdown → HTML canonico per i campi collaborativi
 * (Task.description, Note.content) e per il seeding Yjs (render.ts).
 *
 * Pipeline: marked → sanitize-html (stessa allowlist del sidecar, da
 * sanitize-config.ts) → round-trip nello schema ProseMirror condiviso
 * (generateJSON + generateHTML con collabExtensions). Il round-trip È
 * l'allowlist strutturale: ciò che lo schema TipTap non conosce viene
 * scartato, quindi l'HTML risultante è per costruzione identico a quello
 * che produrrebbe l'editor collaborativo — niente markup "quasi giusto"
 * che il primo write-back del sidecar normalizzerebbe in modo diverso.
 *
 * Node-only (usa @tiptap/html/server, come render.ts): mai nel bundle client.
 */

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: ALLOWED_ATTR,
  allowedSchemes: ALLOWED_SCHEMES,
};

/**
 * Le menzioni nascono dal trigger "@" dell'editor, non dal markdown: il
 * markdown non ha una sintassi per le menzioni, quindi un nodo mention in un
 * input markdown è per definizione **iniettato** — e non è innocuo, perché
 * `extractMentionIds` lo rilegge e fa partire una notifica "ti ha menzionato"
 * (task.service / note.service). Senza questo filtro, un documento importato
 * potrebbe far arrivare notifiche a chiunque, con un link a contenuto che
 * l'autore del documento controlla: spam, e un discreto vettore di phishing
 * interno.
 *
 * Si tolgono gli attributi che fanno di uno span un nodo mention; il testo
 * resta, quindi non si perde nulla di leggibile.
 */
const SANITIZE_INPUT: sanitizeHtml.IOptions = {
  ...SANITIZE_OPTIONS,
  transformTags: {
    span: (tagName, attribs) =>
      attribs["data-type"] === "mention" ? { tagName, attribs: {} } : { tagName, attribs },
  },
};

/** Una lista GFM fatta solo di voci `- [ ]` / `- [x]`: diventa una checklist. */
function isChecklist(list: Tokens.List): boolean {
  return !list.ordered && list.items.length > 0 && list.items.every((item) => item.task);
}

/** Alert di GitHub (`> [!NOTE]`) → variante del callout. */
const ALERT_VARIANTS: Record<string, CalloutVariant> = {
  NOTE: "info",
  IMPORTANT: "info",
  TIP: "success",
  WARNING: "warning",
  CAUTION: "warning",
};
const ALERT_MARKER = /^\[!(NOTE|IMPORTANT|TIP|WARNING|CAUTION)\]/i;

/**
 * Istanza dedicata (non il `marked` globale, che il paste delle tabelle usa
 * lato client): GFM on, niente `breaks` (un solo newline non è un <br>, come
 * su GitHub). Le checklist escono nella forma di TaskList/TaskItem; le liste
 * miste perdono le caselle (vedi unsupportedMarkdownFeatures). Gli alert di
 * GitHub fatti di soli paragrafi diventano callout; con liste o titoli dentro
 * restano citazioni (il callout accetta solo paragrafi).
 */
const parser = new Marked({
  async: false,
  gfm: true,
  breaks: false,
  renderer: {
    checkbox: () => "",
    blockquote(token) {
      const marker = ALERT_MARKER.exec(token.text);
      if (!marker) return false;
      if (!token.tokens.every((t) => t.type === "paragraph" || t.type === "space")) return false;
      const variant = ALERT_VARIANTS[marker[1].toUpperCase()];
      const body = this.parser.parse(token.tokens).replace(/^<p>\s*\[![a-z]+\]\s*/i, "<p>");
      return `<div data-type="callout" data-variant="${variant}">${body}</div>`;
    },
    list(token) {
      if (!isChecklist(token)) return false;
      const items = token.items
        .map(
          (item) =>
            `<li data-type="taskItem" data-checked="${item.checked ? "true" : "false"}">${this.parser.parse(item.tokens)}</li>`,
        )
        .join("");
      return `<ul data-type="taskList">${items}</ul>`;
    },
  },
});

/**
 * Converte markdown nell'HTML canonico dello schema collaborativo. Per input
 * senza contenuto ritorna un paragrafo vuoto (stessa garanzia del vecchio
 * seeding: mai un doc senza nodi).
 */
export function markdownToHtml(markdown: string): string {
  // Le tabelle GFM diventano <table> e lo schema (TableKit) le accoglie;
  // l'allineamento delle colonne si perde (vedi ALLOWED_ATTR in sanitize-config).
  const raw = parser.parse(markdown) as string;
  const sanitized = sanitizeHtml(raw, SANITIZE_INPUT);
  const json = generateJSON(sanitized, collabExtensions());
  // Sanitize anche in USCITA, non solo in ingresso: generateHTML aggiunge
  // attributi propri (es. target/rel sui link della Link extension) che il
  // write-back del sidecar — sanitizeHtml(ydocToHtml(...)) — spoglierebbe.
  // Chiudendo con la STESSA sanitizzazione, le due pipeline producono HTML
  // puntualmente identico e il confronto "unchanged" del doc-import non
  // vede mai differenze fittizie (vedi il test di parità col write-back).
  const html = sanitizeHtml(generateHTML(json, collabExtensions()), SANITIZE_OPTIONS);
  return html.trim().length > 0 ? html : "<p></p>";
}

/**
 * Costrutti markdown che la conversione perde o degrada: il chiamante li
 * riporta come warning nell'esito invece di lasciarli sparire in silenzio.
 * Etichette leggibili (finiscono nella risposta all'utente/al modello).
 */
export function unsupportedMarkdownFeatures(markdown: string): string[] {
  const warnings: string[] = [];
  let hasImage = false;
  let hasMixedChecklist = false;

  // Sui token, non sulle righe: così i code fence si escludono da soli.
  const visit = (tokens: Token[]) => {
    for (const token of tokens) {
      if (token.type === "image") hasImage = true;
      if (token.type === "list") {
        const list = token as Tokens.List;
        if (list.items.some((item) => item.task) && !isChecklist(list)) hasMixedChecklist = true;
      }
      const children = token as { tokens?: Token[]; items?: Token[] };
      if (children.tokens) visit(children.tokens);
      if (children.items) visit(children.items);
    }
  };
  visit(parser.lexer(markdown));

  if (hasImage)
    warnings.push("immagini scartate (le immagini non esistono nell'editor)");
  if (hasMixedChecklist)
    warnings.push(
      "liste che mescolano voci con casella e voci semplici: le caselle sono state tolte (serve una lista di sole caselle)",
    );
  return warnings;
}
