import "dotenv/config";
import { PDFDocument } from "pdf-lib";

/**
 * Smoke test del sidecar PDF (services/pdf, Fase 5a editor preventivi).
 *
 * NON avvia niente: presuppone un sidecar già in ascolto. Manda due documenti:
 *
 * 1. un documento HTML autocontenuto (due pagine A4 forzate da un page-break)
 *    e verifica che torni davvero un PDF: stato 200, magic bytes `%PDF-`,
 *    dimensione plausibile e numero di pagine leggibile con pdf-lib;
 * 2. un documento con un `<img>` che punta a un indirizzo che non risponde:
 *    con il blocco di rete del sidecar (`blockAllNetwork` in
 *    services/pdf/browser.ts) la stampa esce comunque, subito. Senza, Chromium
 *    resterebbe in attesa di quella richiesta e la risposta sarebbe un 504 a
 *    timeout scaduto (30s di default) — cioè lo slot di rendering occupato che
 *    il fix F-02 chiude.
 *
 * È qui e non nei test unitari perché serve un Chromium vero: browser.test.ts
 * prova la regola, questo prova il comportamento del renderer.
 *
 * Uso:
 *   # in un terminale
 *   PDF_INTERNAL_SECRET=... PDF_CHROMIUM_PATH=/usr/bin/chromium pnpm dev:pdf
 *   # in un altro
 *   node scripts/pdf-smoke.mjs
 *
 * Env: PDF_INTERNAL_URL (default http://localhost:4367), PDF_INTERNAL_SECRET
 * (lo stesso valore passato al sidecar).
 */

const base = process.env.PDF_INTERNAL_URL ?? "http://localhost:4367";
const secret = process.env.PDF_INTERNAL_SECRET?.trim();

if (!secret) {
  console.error(
    "[pdf-smoke] PDF_INTERNAL_SECRET non impostato: il sidecar risponderebbe 401.",
  );
  process.exit(1);
}

/** Documento di prova: solo CSS inline, nessun asset di rete (come i preventivi). */
const html = `<!doctype html>
<html lang="it">
  <head>
    <meta charset="utf-8" />
    <title>Smoke PDF</title>
    <style>
      @page { size: A4; margin: 20mm; }
      body { font-family: Helvetica, Arial, sans-serif; color: #111; }
      h1 { font-size: 22pt; margin: 0 0 8mm; }
      .box { background: #eef3ff; padding: 6mm; border: 1px solid #99b; }
      .page-2 { break-before: page; page-break-before: always; }
    </style>
  </head>
  <body>
    <h1>Preventivo di prova</h1>
    <p>Riga di testo per verificare il rendering dei font nel container.</p>
    <div class="box">Sfondo colorato: verifica di printBackground.</div>
    <div class="page-2"><h1>Seconda pagina</h1><p>Interruzione di pagina forzata.</p></div>
  </body>
</html>`;

/**
 * Documento con un'immagine remota: 10.255.255.1 è un indirizzo privato che
 * non risponde, quindi senza il blocco di rete Chromium ci aspetta sopra.
 */
const htmlWithRemoteImage = `<!doctype html>
<html lang="it">
  <head><meta charset="utf-8" /><title>Immagine remota</title></head>
  <body>
    <h1>Documento con immagine esterna</h1>
    <img src="http://10.255.255.1/pixel.png" alt="immagine che non deve essere richiesta" />
  </body>
</html>`;

function fail(message) {
  console.error(`[pdf-smoke] FALLITO: ${message}`);
  process.exit(1);
}

/** Manda un documento al sidecar e verifica che la risposta sia un PDF. */
async function render(label, documentHtml) {
  const startedAt = Date.now();
  const response = await fetch(`${base}/render`, {
    method: "POST",
    headers: { "x-pdf-secret": secret, "Content-Type": "application/json" },
    body: JSON.stringify({ html: documentHtml }),
  });
  const ms = Date.now() - startedAt;

  if (response.status !== 200) {
    fail(
      `${label}: stato ${response.status} dopo ${ms}ms — ${await response.text().catch(() => "")}`,
    );
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  const magic = Buffer.from(bytes.subarray(0, 5)).toString("latin1");
  if (magic !== "%PDF-") {
    fail(`${label}: magic bytes inattesi (${JSON.stringify(magic)}).`);
  }

  return { bytes, ms, contentType: response.headers.get("content-type") };
}

const autoportante = await render("documento autoportante", html);
if (autoportante.bytes.length <= 5 * 1024) {
  fail(`documento autoportante: PDF troppo piccolo (${autoportante.bytes.length} byte).`);
}
const doc = await PDFDocument.load(autoportante.bytes);
console.log(
  `[pdf-smoke] OK autoportante content-type=${autoportante.contentType} byte=${autoportante.bytes.length} pagine=${doc.getPageCount()} ms=${autoportante.ms}`,
);

// Un 504 qui (o un tempo vicino a PDF_TIMEOUT_MS) significa che il sidecar ha
// davvero provato a scaricare l'immagine: il blocco di rete non è attivo.
const conImmagine = await render("documento con immagine remota", htmlWithRemoteImage);
console.log(
  `[pdf-smoke] OK immagine remota ignorata byte=${conImmagine.bytes.length} ms=${conImmagine.ms}`,
);
