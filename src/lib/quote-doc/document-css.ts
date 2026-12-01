/**
 * CSS del documento preventivo: completo e autosufficiente.
 *
 * NON è Tailwind e non deve diventarlo. Lo stesso foglio veste l'anteprima nel
 * browser e la stampa nel sidecar (Fase 5), dove non esiste nessuna pipeline
 * CSS dell'app: tutto ciò che serve al documento sta qui dentro, comprese le
 * dichiarazioni `@font-face`, che ricevono le sorgenti dal chiamante perché
 * l'anteprima le serve da `/fonts/...` e la stampa da un percorso assoluto.
 *
 * Linguaggio visivo: sobrio e professionale — testo quasi-nero, molta aria,
 * separazioni affidate ai bordi e non alle ombre, un solo accento neutro
 * scuro. È lo stesso registro del tema "Linear-like" dell'app
 * (src/app/globals.css), tradotto in valori fissi: un documento non ha tema
 * chiaro/scuro, si stampa sempre su carta bianca.
 */
import { DEFAULT_QUOTE_DOC_FONT, quoteDocFontStack, type QuoteDocFontKey } from "./fonts";
import type { QuoteDocFontSource } from "./types";

function fontFaces(fonts: QuoteDocFontSource[]): string {
  return fonts
    .map(
      (font) => `@font-face {
  font-family: "${font.family}";
  font-style: ${font.style};
  font-weight: ${font.weight};
  font-display: swap;
  src: url("${font.src}") format("woff2");
}`,
    )
    .join("\n");
}

/**
 * Foglio di stile completo del documento, font compresi. `fonts` sono le
 * sorgenti `@font-face` del font scelto (`quoteDocFontSources`, o le loro
 * versioni incorporate per la stampa).
 */
export function buildDocumentCss(
  fonts: QuoteDocFontSource[] = [],
  fontKey: QuoteDocFontKey = DEFAULT_QUOTE_DOC_FONT,
): string {
  return `${fontFaces(fonts)}

@page {
  size: A4;
  margin: 18mm 16mm;
}

.qdoc-page {
  box-sizing: border-box;
  width: 210mm;
  min-height: 297mm;
  margin: 0 auto;
  padding: 18mm 16mm;
  background: #ffffff;
}

@media screen {
  .qdoc-page {
    box-shadow: 0 1px 2px rgba(16, 16, 20, 0.06), 0 8px 24px rgba(16, 16, 20, 0.08);
  }
}

/* In stampa i margini li mette @page: il contenitore torna a essere un
   semplice blocco, altrimenti i 18mm verrebbero contati due volte. */
@media print {
  .qdoc-page {
    width: auto;
    min-height: 0;
    margin: 0;
    padding: 0;
    box-shadow: none;
  }
}

.qdoc {
  --qdoc-ink: #16161a;
  --qdoc-muted: #6a6a76;
  --qdoc-line: #e3e3e8;
  --qdoc-accent: #16161a;
  --qdoc-surface: #f7f7f9;
  font-family: ${quoteDocFontStack(fontKey)};
  font-size: 10.5pt;
  line-height: 1.55;
  color: var(--qdoc-ink);
  font-variant-numeric: tabular-nums;
  text-rendering: geometricPrecision;
  /* I fondini chiari del riepilogo e i marcatori della timeline devono
     sopravvivere alla stampa, che di default li scarta. */
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}

.qdoc * {
  box-sizing: border-box;
}

.qdoc p,
.qdoc ul,
.qdoc ol,
.qdoc h1,
.qdoc h2,
.qdoc h3,
.qdoc h4 {
  margin: 0;
}

.qdoc a {
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 2px;
}

/* --- Testata ------------------------------------------------------------ */

.qdoc-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12mm;
  padding-bottom: 6mm;
  border-bottom: 1px solid var(--qdoc-line);
}

/* Colonna destra della testata: emittente sopra, coordinate del documento
   sotto, tutto allineato al margine. */
.qdoc-header-issuer {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4mm;
  text-align: right;
}

/* Aree logo limitate, uguali per cliente ed emittente: un caricamento enorme
   non deve sfondare la testata. Dimensioni auto con i soli max-*: un file
   piccolo resta alla sua grandezza naturale, non viene ingrandito. */
.qdoc-brand-logo,
.qdoc-client-logo {
  display: block;
  width: auto;
  height: auto;
  max-height: 14mm;
  max-width: 48mm;
  object-fit: contain;
}

.qdoc-brand-name {
  font-size: 13pt;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.qdoc-brand-site {
  margin-top: 1mm;
  font-size: 8.5pt;
  color: var(--qdoc-muted);
}

.qdoc-meta {
  text-align: right;
  font-size: 8.5pt;
  color: var(--qdoc-muted);
}

.qdoc-meta-number {
  display: block;
  font-size: 11pt;
  font-weight: 600;
  color: var(--qdoc-ink);
  letter-spacing: 0.02em;
}

.qdoc-meta-row {
  display: block;
  margin-top: 1mm;
}

/* --- Titolo e parti ----------------------------------------------------- */

.qdoc-title-block {
  margin-top: 10mm;
}

.qdoc-title {
  font-size: 22pt;
  font-weight: 600;
  line-height: 1.15;
  letter-spacing: -0.02em;
}

.qdoc-subtitle {
  margin-top: 2mm;
  font-size: 12pt;
  color: var(--qdoc-muted);
}

.qdoc-parties {
  display: flex;
  gap: 14mm;
  margin-top: 8mm;
}

.qdoc-party-label {
  font-size: 7.5pt;
  font-weight: 600;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--qdoc-muted);
}

.qdoc-party-name {
  margin-top: 1.5mm;
  font-size: 11pt;
  font-weight: 600;
}

.qdoc-party-line {
  font-size: 9pt;
  color: var(--qdoc-muted);
}

.qdoc-subject {
  margin-top: 7mm;
  padding: 4mm 5mm;
  background: var(--qdoc-surface);
  border-left: 2px solid var(--qdoc-accent);
}

.qdoc-subject-label {
  display: block;
  font-size: 7.5pt;
  font-weight: 600;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--qdoc-muted);
}

.qdoc-subject-text {
  margin-top: 1mm;
  font-size: 10.5pt;
}

/* --- Blocchi ------------------------------------------------------------ */

.qdoc-block {
  margin-top: 11mm;
}

.qdoc-block-title {
  font-size: 13pt;
  font-weight: 600;
  letter-spacing: -0.01em;
  padding-bottom: 2mm;
  border-bottom: 1px solid var(--qdoc-line);
  /* Un titolo di blocco da solo in fondo alla pagina non ha senso. */
  break-after: avoid;
  page-break-after: avoid;
}

.qdoc-rich > *:first-child {
  margin-top: 0;
}

.qdoc-rich p,
.qdoc-rich ul,
.qdoc-rich ol,
.qdoc-rich blockquote {
  margin: 0 0 2.5mm;
}

.qdoc-rich ul,
.qdoc-rich ol {
  padding-left: 6mm;
}

/* Marcatori espliciti: nell'anteprima il documento vive dentro la pagina
   dell'app, dove il reset di Tailwind (preflight) azzera il list-style. Nel
   PDF sarebbero comunque i default di Chromium: scriverli qui tiene i due
   rendering identici. La checklist resta senza marcatori (regola più
   specifica più sotto). */
.qdoc-rich ul {
  list-style: disc;
}

.qdoc-rich ol {
  list-style: decimal;
}

.qdoc-rich ul ul {
  list-style: circle;
}

.qdoc-rich li {
  margin-bottom: 1mm;
}

.qdoc-rich h1,
.qdoc-rich h2,
.qdoc-rich h3 {
  margin: 4mm 0 2mm;
  font-size: 11pt;
  font-weight: 600;
  break-after: avoid;
  page-break-after: avoid;
}

.qdoc-rich blockquote {
  padding-left: 4mm;
  border-left: 2px solid var(--qdoc-line);
  color: var(--qdoc-muted);
}

/* Tabelle scritte nell'editor (TableKit): stessa linea sottile di .qdoc-table. */
.qdoc-rich table {
  width: 100%;
  margin: 0 0 3mm;
  border-collapse: collapse;
  font-size: 9pt;
}

.qdoc-rich tr {
  break-inside: avoid;
  page-break-inside: avoid;
}

.qdoc-rich th,
.qdoc-rich td {
  padding: 1.5mm 2mm;
  border: 1px solid var(--qdoc-line);
  text-align: left;
  vertical-align: top;
}

.qdoc-rich th {
  background: var(--qdoc-surface);
  font-weight: 600;
}

.qdoc-rich th p,
.qdoc-rich td p {
  margin: 0;
}

.qdoc-rich img {
  max-width: 100%;
}

/* Checklist dell'editor: nell'HTML salvato non c'è <input> (allowlist), la
   casella è lo <span> e la spunta arriva da li[data-checked]. */
.qdoc-rich ul[data-type="taskList"] {
  padding-left: 0;
  list-style: none;
}

.qdoc-rich ul[data-type="taskList"] > li {
  display: flex;
  gap: 2mm;
}

.qdoc-rich ul[data-type="taskList"] > li > label > span {
  display: block;
  width: 3mm;
  height: 3mm;
  margin-top: 0.6mm;
  border: 1px solid var(--qdoc-muted);
  border-radius: 0.6mm;
}

.qdoc-rich ul[data-type="taskList"] > li[data-checked="true"] > label > span {
  border-color: var(--qdoc-accent);
  background: var(--qdoc-accent);
}

.qdoc-rich ul[data-type="taskList"] > li > div > p {
  margin: 0;
}

/* Toggle: il render li stampa aperti (vedi rich() in render.ts); nel
   documento non servono freccia né interazione, solo titolo e contenuto. */
.qdoc-rich details {
  margin: 0 0 2.5mm;
}

.qdoc-rich details > summary {
  display: block;
  margin-bottom: 1mm;
  font-weight: 600;
  list-style: none;
}

.qdoc-rich details > summary::-webkit-details-marker {
  display: none;
}

.qdoc-rich details > div[data-type="detailsContent"] {
  padding-left: 4mm;
}

.qdoc-rich mark {
  padding: 0 0.3mm;
  background: #fbeeb8;
  color: inherit;
}

/* Callout: nel documento basta il filetto colorato, senza icona. */
.qdoc-rich div[data-type="callout"] {
  margin: 0 0 2.5mm;
  padding: 2mm 3mm;
  border-left: 2px solid var(--qdoc-accent);
  background: var(--qdoc-surface);
  break-inside: avoid;
  page-break-inside: avoid;
}

.qdoc-rich div[data-type="callout"] > p:last-child {
  margin-bottom: 0;
}

.qdoc-rich code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9pt;
  background: var(--qdoc-surface);
  padding: 0 1mm;
}

/* --- Fasi --------------------------------------------------------------- */

.qdoc-phase {
  margin-top: 7mm;
  padding-top: 5mm;
  border-top: 1px solid var(--qdoc-line);
}

.qdoc-phase:first-of-type {
  border-top: none;
  padding-top: 0;
}

/* Testata + sottotitolo della fase non si separano mai dal primo paragrafo:
   una fase che inizia con il solo titolo in fondo alla pagina si legge male. */
.qdoc-phase-lead {
  break-inside: avoid;
  page-break-inside: avoid;
  break-after: avoid;
  page-break-after: avoid;
}

.qdoc-phase-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8mm;
}

.qdoc-phase-title {
  font-size: 11.5pt;
  font-weight: 600;
}

.qdoc-phase-index {
  color: var(--qdoc-muted);
  font-weight: 500;
}

.qdoc-phase-amount {
  font-size: 11pt;
  font-weight: 600;
  white-space: nowrap;
}

.qdoc-phase-subtitle {
  margin-top: 1mm;
  font-size: 9.5pt;
  color: var(--qdoc-muted);
}

.qdoc-phase-body {
  margin-top: 3mm;
}

.qdoc-phase-facts {
  display: flex;
  flex-wrap: wrap;
  gap: 3mm 10mm;
  margin-top: 3mm;
  padding-top: 2.5mm;
  border-top: 1px dashed var(--qdoc-line);
  font-size: 9pt;
}

.qdoc-fact-label {
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  font-size: 7.5pt;
  color: var(--qdoc-muted);
}

.qdoc-fact-value {
  display: block;
}

/* --- Riepilogo economico ------------------------------------------------ */

.qdoc-table {
  width: 100%;
  margin-top: 5mm;
  border-collapse: collapse;
  font-size: 10pt;
}

.qdoc-table th {
  text-align: left;
  font-size: 7.5pt;
  font-weight: 600;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--qdoc-muted);
  padding-bottom: 2mm;
  border-bottom: 1px solid var(--qdoc-line);
}

.qdoc-table td {
  padding: 2.5mm 0;
  border-bottom: 1px solid var(--qdoc-line);
  vertical-align: top;
}

.qdoc-amount {
  text-align: right;
  white-space: nowrap;
}

.qdoc-table tfoot td {
  border-bottom: none;
  padding: 1.5mm 0;
  color: var(--qdoc-muted);
}

.qdoc-table tfoot .qdoc-total td {
  padding-top: 3mm;
  border-top: 2px solid var(--qdoc-accent);
  font-size: 12pt;
  font-weight: 600;
  color: var(--qdoc-ink);
}

.qdoc-total-days {
  margin-top: 3mm;
  font-size: 9pt;
  color: var(--qdoc-muted);
}

/* --- Tempistiche -------------------------------------------------------- */

.qdoc-timeline {
  list-style: none;
  margin: 5mm 0 0;
  padding: 0 0 0 6mm;
  border-left: 1px solid var(--qdoc-line);
}

.qdoc-timeline-item {
  position: relative;
  padding-bottom: 4mm;
  break-inside: avoid;
  page-break-inside: avoid;
}

.qdoc-timeline-item:last-child {
  padding-bottom: 0;
}

.qdoc-timeline-item::before {
  content: "";
  position: absolute;
  left: -7.1mm;
  top: 1.8mm;
  width: 2.2mm;
  height: 2.2mm;
  border-radius: 50%;
  background: var(--qdoc-accent);
}

.qdoc-timeline-label {
  font-weight: 600;
  font-size: 10pt;
}

.qdoc-timeline-period {
  display: block;
  font-size: 9pt;
  color: var(--qdoc-muted);
}

/* --- Clausole e sezioni ------------------------------------------------- */

.qdoc-clause {
  margin-top: 5mm;
  break-inside: avoid;
  page-break-inside: avoid;
}

.qdoc-clause-title {
  font-size: 10.5pt;
  font-weight: 600;
  margin-bottom: 1.5mm;
  break-after: avoid;
  page-break-after: avoid;
}

.qdoc-clause-body,
.qdoc-section-body {
  margin-top: 4mm;
  font-size: 9.5pt;
  color: #2c2c34;
}

.qdoc-clause-body {
  margin-top: 0;
}

/* --- Spazio firme ------------------------------------------------------- */

.qdoc-signatures {
  display: flex;
  justify-content: space-between;
  gap: 16mm;
  margin-top: 14mm;
  break-inside: avoid;
  page-break-inside: avoid;
}

.qdoc-signature {
  flex: 0 1 70mm;
  display: flex;
  flex-direction: column;
  gap: 1.5mm;
}

.qdoc-signature-label {
  font-size: 7.5pt;
  font-weight: 600;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--qdoc-muted);
}

/* La riga su cui si firma: alta abbastanza per una firma a mano, e con la
   firma caricata appoggiata sopra. */
.qdoc-signature-line {
  height: 20mm;
  display: flex;
  align-items: flex-end;
  border-bottom: 1px solid var(--qdoc-ink);
}

.qdoc-signature-img {
  max-height: 18mm;
  max-width: 60mm;
  object-fit: contain;
}

.qdoc-signature-name {
  font-weight: 500;
}

.qdoc-signature-date {
  margin-top: 5mm;
  padding-top: 1mm;
  border-top: 1px solid var(--qdoc-line);
  font-size: 8.5pt;
  color: var(--qdoc-muted);
}

/* --- Piè di pagina ------------------------------------------------------ */

.qdoc-footer {
  margin-top: 12mm;
  padding-top: 4mm;
  border-top: 1px solid var(--qdoc-line);
  font-size: 8.5pt;
  color: var(--qdoc-muted);
  display: flex;
  justify-content: space-between;
  gap: 8mm;
}

/* --- Utility di impaginazione ------------------------------------------- */

.qdoc-break-avoid {
  break-inside: avoid;
  page-break-inside: avoid;
}

.qdoc-break-before {
  break-before: page;
  page-break-before: always;
}
`;
}
