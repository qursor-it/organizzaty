#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Copia i woff2 dei font del documento preventivo in `public/fonts/quote-doc/`,
 * col nome `{chiave}-{peso}.woff2` che si aspetta src/lib/quote-doc/fonts.ts.
 *
 * Servono al documento, che ha un CSS autosufficiente (vedi
 * src/lib/quote-doc/document-css.ts): dichiara i propri `@font-face` e non può
 * appoggiarsi a next/font, che espone la famiglia dietro un nome generato. Lo
 * stesso foglio funziona anche nel sidecar di stampa, dove next/font non esiste.
 *
 * Solo i quattro pesi usati dal documento, file statici (i più compatibili coi
 * motori di stampa). Dei pacchetti @fontsource basta il subset latin: copre
 * accenti italiani e simbolo dell'euro.
 */
const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const dest = resolve(root, "public/fonts/quote-doc");

const GEIST = { 400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold" };

/** Chiave del font → file sorgente di un peso. */
const FONTS = {
  geist: (w) => `node_modules/geist/dist/fonts/geist-sans/Geist-${GEIST[w]}.woff2`,
  inter: (w) => `node_modules/@fontsource/inter/files/inter-latin-${w}-normal.woff2`,
  "ibm-plex-sans": (w) =>
    `node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-${w}-normal.woff2`,
  "source-serif-4": (w) =>
    `node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-${w}-normal.woff2`,
};

mkdirSync(dest, { recursive: true });
let copied = 0;
for (const [key, source] of Object.entries(FONTS)) {
  for (const weight of [400, 500, 600, 700]) {
    const from = resolve(root, source(weight));
    if (!existsSync(from)) {
      console.warn(`[copy-doc-fonts] ${source(weight)} non trovato, skip.`);
      continue;
    }
    copyFileSync(from, resolve(dest, `${key}-${weight}.woff2`));
    copied += 1;
  }
}
console.log(`[copy-doc-fonts] Copiati ${copied} font in public/fonts/quote-doc/`);
