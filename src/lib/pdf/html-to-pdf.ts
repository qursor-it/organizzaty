/**
 * Client server-to-server verso il sidecar PDF (vedi services/pdf/index.ts):
 * manda un documento HTML autocontenuto (CSS inline + asset data-URI, nessuna
 * richiesta di rete durante il rendering) e riceve i byte di un PDF A4.
 *
 * Chromium non gira nell'immagine dell'app: vive nel container `pdf`,
 * raggiunto su `PDF_INTERNAL_URL` e protetto dall'header `x-pdf-secret`, che
 * porta `PDF_INTERNAL_SECRET` — segreto DEDICATO a questo canale, non più
 * `AUTH_SECRET`: il container che esegue Chromium su HTML degli utenti non
 * deve possedere la chiave di firma delle sessioni (vedi services/pdf/auth.ts).
 *
 * Solo lato server: non importare da componenti client (il secret non deve
 * mai finire nel bundle del browser).
 */

/** Default di sviluppo: sidecar avviato in locale con `pnpm dev:pdf`. */
const DEFAULT_PDF_INTERNAL_URL = "http://localhost:4367";

/**
 * Timeout lato app: poco sopra quello del sidecar (`PDF_TIMEOUT_MS`, default
 * 30s), così in caso di documento lento è il sidecar a rispondere 504 con il
 * suo messaggio, e questo scatta solo se è il sidecar stesso a non rispondere
 * (processo bloccato, connessione half-open).
 */
const REQUEST_TIMEOUT_MS = 35_000;

/**
 * Renderizza HTML in PDF. Lancia un Error (→ INTERNAL_ERROR nell'envelope API,
 * vedi src/lib/api.ts) se il sidecar non è configurato, non risponde o
 * restituisce un errore: la generazione di un PDF non è best-effort, chi la
 * chiede deve accorgersi del fallimento.
 */
export async function renderHtmlToPdf(html: string): Promise<Uint8Array> {
  const base = process.env.PDF_INTERNAL_URL ?? DEFAULT_PDF_INTERNAL_URL;
  // Nessun ripiego su AUTH_SECRET: senza il segreto dedicato la generazione
  // non parte, così un ambiente configurato a metà si vede subito invece di
  // reintrodurre di nascosto il segreto di sessione nel canale.
  const secret = process.env.PDF_INTERNAL_SECRET?.trim();
  if (!secret) {
    throw new Error("Generazione PDF non configurata: PDF_INTERNAL_SECRET mancante.");
  }

  let response: Response;
  try {
    response = await fetch(`${base}/render`, {
      method: "POST",
      headers: {
        "x-pdf-secret": secret,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ html }),
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new Error("Servizio di generazione PDF non raggiungibile.");
  }

  if (!response.ok) {
    // Il body d'errore del sidecar è volutamente generico: non lo propaghiamo,
    // basta lo stato per distinguere "riprova" (503/504) da "errore interno".
    throw new Error(`Generazione PDF fallita (stato ${response.status}).`);
  }

  return new Uint8Array(await response.arrayBuffer());
}
