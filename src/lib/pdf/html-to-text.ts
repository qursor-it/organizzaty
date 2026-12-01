import sanitizeHtml from "sanitize-html";

/**
 * Converte l'HTML di un campo rich-text collaborativo (Quote.notes, ecc.) in
 * testo semplice per un consumer che non sa renderizzare HTML: oggi il solo
 * caso reale e' il PDF preventivo generato con pdf-lib (vedi quote-pdf.ts,
 * alimentato da quote.service.ts). Framework-free (nessun import Next/React):
 * riusabile ovunque un campo collaborativo debba "degradare" a plain text.
 *
 * Passi:
 * 1. I confini di blocco/riga (chiusura p/li/h1-h6, tag br) diventano "\n"
 *    PRIMA di rimuovere i tag: altrimenti "<p>Uno</p><p>Due</p>" collasserebbe
 *    in "UnoDue" invece di due righe distinte.
 * 2. sanitize-html toglie ogni tag residuo. Decodifica già in questo passo la
 *    maggior parte delle entity HTML (&nbsp;, &euro;, &#39;, ecc.), ma lascia
 *    deliberatamente ri-escapate &amp;/&lt;/&gt;/&quot; perché il suo output è
 *    pensato per restare "HTML sicuro da reinserire", non plain text finale.
 * 3. Un ultimo passo decodifica proprio queste entity residue, poi righe
 *    vuote e spazi in eccesso vengono normalizzati.
 *
 * Input gia' in plain text (nessun tag, es. contenuto legacy pre-migrazione a
 * rich text) passa sostanzialmente invariato (a parte trim e collasso spazi).
 */
export function htmlToPlainText(html: string | null | undefined): string {
  if (!html) return "";

  const withLineBreaks = html
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\/\s*(p|li|h[1-6])\s*>/gi, "\n");

  const stripped = sanitizeHtml(withLineBreaks, {
    allowedTags: [],
    allowedAttributes: {},
  });

  // sanitize-html decodifica le entity durante il parsing ma lascia lo spazio
  // unificatore (nbsp) come carattere Unicode 0x00A0: lo normalizziamo a uno
  // spazio normale (costruito da codice carattere, non da un nbsp letterale
  // nel sorgente, per restare leggibile e non sembrare un no-op silenzioso).
  const nbsp = String.fromCharCode(0x00a0);
  const withNormalSpaces = stripped.split(nbsp).join(" ");

  // Ultimo giro di decodifica per le entity che sanitize-html lascia
  // volutamente escapate (il suo output è "HTML sicuro", non plain text):
  // &lt;/&gt;/&quot;/&#39;/&apos; prima, &amp; per ultima per non
  // ri-decodificare un "&amp;lt;" letterale in "<".
  const withEntitiesDecoded = withNormalSpaces
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");

  return withEntitiesDecoded
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
