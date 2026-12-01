/**
 * Parsing delle @mention nell'HTML dei campi rich-text (commenti, note,
 * task, ecc.), framework-free (niente DOM/next/react/prisma): condiviso tra
 * l'app e il sidecar collab (vedi services/collab/hooks.ts).
 *
 * L'HTML è quello prodotto dall'estensione Mention di TipTap: uno span
 * `<span data-type="mention" data-id="…">…</span>` per ogni mention. Il
 * regex tollera ordine attributi qualsiasi, apici singoli/doppi e attributi
 * extra frapposti (es. `data-label`, `class`) — non parsiamo un DOM vero,
 * solo il sottoinsieme di markup che l'editor può produrre.
 */

const SPAN_TAG_RE = /<span\b([^>]*)>/gi;
const ATTR_RE = /([a-zA-Z0-9_:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

/** Estrae gli attributi di un tag da una stringa tipo `class="x" data-id='u1'`. */
function parseAttrs(attrsSource: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const m of attrsSource.matchAll(ATTR_RE)) {
    const name = m[1].toLowerCase();
    const value = m[3] !== undefined ? m[3] : (m[4] ?? "");
    attrs[name] = value;
  }
  return attrs;
}

/**
 * Estrae gli id utente dalle mention (span data-type="mention" data-id="…")
 * in un HTML. Unici, in ordine di apparizione. Non lancia su HTML
 * malformato: un tag `<span ...>` non chiuso semplicemente non produce match.
 */
export function extractMentionIds(html: string | null | undefined): string[] {
  if (!html) return [];

  const ids: string[] = [];
  const seen = new Set<string>();

  for (const match of html.matchAll(SPAN_TAG_RE)) {
    const attrs = parseAttrs(match[1] ?? "");
    const id = attrs["data-id"];
    if (attrs["data-type"] === "mention" && id && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }

  return ids;
}

/** Id presenti in `next` ma non in `prev` (nuove mention). */
export function diffMentionIds(prev: string | null | undefined, next: string): string[] {
  const prevIds = new Set(extractMentionIds(prev));
  return extractMentionIds(next).filter((id) => !prevIds.has(id));
}

// Tag "di blocco" la cui chiusura separa parole (altrimenti "</p><p>" o
// "<br>" incollerebbero due paragrafi senza spazio); i tag inline (strong,
// em, span/mention, ecc.) vengono invece rimossi senza spazio, per non
// spezzare "Mario</strong>," in "Mario ,".
const BLOCK_CLOSE_RE = /<\/(p|div|li|h[1-6]|blockquote|tr|th|td|summary)>/gi;
const BREAK_RE = /<br\s*\/?>/gi;
const TAG_RE = /<[^>]*>/g;
const ENTITY_RE = /&(?:amp|lt|gt|quot|#39|nbsp);/g;
const ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
};

/** Riduce un HTML a testo semplice troncato (per gli snippet delle notifiche). */
export function htmlToSnippet(html: string, max = 140): string {
  const text = html
    .replace(BREAK_RE, " ")
    .replace(BLOCK_CLOSE_RE, " ")
    .replace(TAG_RE, "")
    .replace(ENTITY_RE, (entity) => ENTITY_MAP[entity] ?? entity)
    .replace(/\s+/g, " ")
    .trim();

  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}
