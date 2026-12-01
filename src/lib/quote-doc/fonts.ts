/**
 * Font del documento preventivo: elenco chiuso, scelto in Impostazioni e
 * congelato nello snapshot di ogni versione (una versione vecchia si ristampa
 * col font che aveva).
 *
 * I woff2 li copia `scripts/copy-doc-fonts.mjs` in `public/fonts/quote-doc/`
 * col nome `{chiave}-{peso}.woff2`: è l'unico patto fra lo script e questo
 * file. Sempre file locali, mai un CDN: il sidecar di stampa non ha rete.
 */
import type { QuoteDocFontSource } from "./types";

const SANS =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const SERIF = 'Georgia, "Times New Roman", serif';

export const QUOTE_DOC_FONTS = {
  geist: { label: "Geist", family: "Geist", fallback: SANS },
  inter: { label: "Inter", family: "Inter", fallback: SANS },
  "ibm-plex-sans": { label: "IBM Plex Sans", family: "IBM Plex Sans", fallback: SANS },
  "source-serif-4": { label: "Source Serif 4 (graziato)", family: "Source Serif 4", fallback: SERIF },
} as const;

export type QuoteDocFontKey = keyof typeof QUOTE_DOC_FONTS;

export const QUOTE_DOC_FONT_KEYS = Object.keys(QUOTE_DOC_FONTS) as [
  QuoteDocFontKey,
  ...QuoteDocFontKey[],
];

export const DEFAULT_QUOTE_DOC_FONT: QuoteDocFontKey = "geist";

/** Pesi usati dal documento: i file statici sono i più compatibili con la stampa. */
const WEIGHTS = ["400", "500", "600", "700"];

/** Chiave valida o il default: uno snapshot vecchio (senza chiave) resta su Geist. */
export function resolveQuoteDocFont(key: string | null | undefined): QuoteDocFontKey {
  return (QUOTE_DOC_FONT_KEYS as string[]).includes(key ?? "")
    ? (key as QuoteDocFontKey)
    : DEFAULT_QUOTE_DOC_FONT;
}

/** `@font-face` del font: percorsi `/fonts/...` dell'anteprima (la stampa li incorpora). */
export function quoteDocFontSources(key: QuoteDocFontKey): QuoteDocFontSource[] {
  const { family } = QUOTE_DOC_FONTS[key];
  return WEIGHTS.map((weight) => ({
    family,
    style: "normal",
    weight,
    src: `/fonts/quote-doc/${key}-${weight}.woff2`,
  }));
}

/** Valore di `font-family` del documento, col suo fallback di sistema. */
export function quoteDocFontStack(key: QuoteDocFontKey): string {
  const { family, fallback } = QUOTE_DOC_FONTS[key];
  return `"${family}", ${fallback}`;
}
