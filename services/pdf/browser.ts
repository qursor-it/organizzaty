import { chromium, type Browser } from "playwright-core";

/**
 * Gestione del Chromium del sidecar: un solo browser per processo (avviato
 * pigramente alla prima richiesta e riavviato se crasha), un context nuovo per
 * ogni PDF.
 *
 * Perché un solo browser: l'avvio di Chromium costa ~300-500ms e parecchia RAM;
 * tenerlo caldo rende la generazione di un preventivo praticamente istantanea.
 * Perché un context per richiesta: isola cookie/storage/font-cache tra un
 * documento e l'altro e garantisce che una pagina rimasta appesa non inquini
 * la successiva (il context viene sempre chiuso, anche in timeout).
 *
 * L'HTML in ingresso è autocontenuto (CSS inline + asset data-URI o locali):
 * non serve rete, non ci sono richieste esterne da attendere — e
 * `blockAllNetwork` lo impone invece di limitarsi a presupporlo.
 */

/** Timeout scaduto durante il rendering: il server lo traduce in 504. */
export class PdfTimeoutError extends Error {
  constructor(message = "timeout di rendering") {
    super(message);
    this.name = "PdfTimeoutError";
  }
}

let browserPromise: Promise<Browser> | null = null;

/** true se il browser è avviato e connesso (usato da GET /healthz). */
export function isBrowserReady(): boolean {
  return currentBrowser?.isConnected() === true;
}

let currentBrowser: Browser | null = null;

async function launchBrowser(): Promise<Browser> {
  const executablePath = process.env.PDF_CHROMIUM_PATH || undefined;
  const browser = await chromium.launch({
    // Chromium di distribuzione (pacchetto Debian nell'immagine, vedi stage
    // `pdf` del Dockerfile): playwright-core non scarica nessun browser.
    executablePath,
    args: [
      // Il container gira già isolato e senza privilegi: il sandbox di Chromium
      // richiederebbe CAP_SYS_ADMIN o user namespace non disponibili.
      "--no-sandbox",
      // /dev/shm di default in Docker è 64MB: senza questo flag Chromium va in
      // crash sui documenti grandi (in compose alziamo comunque shm_size).
      "--disable-dev-shm-usage",
      // Rendering dei font deterministico tra host diversi: stesso PDF ovunque.
      "--font-render-hinting=none",
    ],
  });
  browser.on("disconnected", () => {
    console.error("[pdf] browser disconnesso: verrà riavviato alla prossima richiesta");
    currentBrowser = null;
    browserPromise = null;
  });
  currentBrowser = browser;
  console.log(
    `[pdf] chromium avviato eseguibile=${executablePath ?? "(default playwright)"}`,
  );
  return browser;
}

/** Browser singleton: lo avvia se serve, lo riavvia se nel frattempo è morto. */
async function getBrowser(attempt = 0): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = launchBrowser().catch((error: unknown) => {
      // Un avvio fallito non deve restare "memorizzato": azzerando la promise
      // la richiesta successiva riprova invece di ereditare l'errore per sempre.
      browserPromise = null;
      throw error;
    });
  }
  const browser = await browserPromise;
  if (!browser.isConnected()) {
    browserPromise = null;
    // Guardia contro il loop: se anche il riavvio nasce già disconnesso è un
    // problema di ambiente (eseguibile mancante, OOM), non una race.
    if (attempt >= 1) throw new Error("chromium non resta connesso dopo il riavvio");
    return getBrowser(attempt + 1);
  }
  return browser;
}

/** Glob che Playwright fa combaciare con QUALUNQUE URL instradabile. */
const ANY_REQUEST = "**/*";

/**
 * Il minimo di `BrowserContext` (o `Page`) che serve a installare il blocco:
 * tenerlo strutturale permette di provare la regola senza avviare Chromium.
 */
export interface NetworkRoutable {
  route(
    pattern: string,
    handler: (route: { abort: () => Promise<void> }) => void,
    // `unknown` e non `void`: Playwright restituisce un Disposable per
    // rimuovere la rotta, che qui non serve — la rotta vive quanto il context.
  ): Promise<unknown>;
}

/**
 * Taglia la rete al documento in stampa: ogni richiesta che Chromium instrada
 * viene abortita subito.
 *
 * Il documento è autoportante per costruzione (CSS inline e immagini in
 * data-URI, vedi src/modules/quotes/quote-version.assets.ts), quindi NESSUNA
 * richiesta uscente è legittima. Senza questo blocco un `<img
 * src="http://postgres:5432/…">` entrato in un campo rich-text diventa una
 * richiesta fatta da Chromium *dalla rete interna* (SSRF cieco), e un URL che
 * non risponde tiene occupato uno dei pochi slot di rendering fino al timeout
 * (con concorrenza 2 bastano due richieste per fermare le stampe).
 *
 * Si installa sul CONTEXT, non sulla singola pagina: vale già prima che la
 * pagina esista — nessuna finestra in cui una richiesta possa sfuggire — e
 * copre anche eventuali pagine figlie (es. un popup) dello stesso context.
 * `data:` e `about:` non passano dal routing di Chromium (non sono richieste di
 * rete), quindi il documento autoportante si stampa identico.
 */
export async function blockAllNetwork(target: NetworkRoutable): Promise<void> {
  await target.route(ANY_REQUEST, (route) => {
    void route.abort().catch(() => {
      // Il context può chiudersi (timeout) con una richiesta ancora in volo:
      // l'abort allora fallisce e non c'è nulla da fare né da segnalare.
    });
  });
}

/**
 * Renderizza un documento HTML autocontenuto in un PDF A4.
 *
 * `preferCSSPageSize` fa vincere l'eventuale `@page { size: … }` del documento
 * sul formato passato qui: il renderer dell'app definisce già la pagina A4 con
 * i suoi margini, questo è solo il default se il CSS non dice niente.
 */
export async function renderPdf(html: string, timeoutMs: number): Promise<Buffer> {
  const browser = await getBrowser();
  const context = await browser.newContext({
    // Ambiente deterministico: date, numeri e valuta formattati come nell'app
    // (il PDF non deve dipendere dal locale dell'host che ospita il container).
    locale: "it-IT",
    timezoneId: "Europe/Rome",
  });

  let timer: NodeJS.Timeout | undefined;
  try {
    const work = (async () => {
      // Prima della pagina, e quindi prima di qualsiasi contenuto: da qui in
      // poi il documento non può fare richieste di rete.
      await blockAllNetwork(context);
      const page = await context.newPage();
      await page.setContent(html, { waitUntil: "load", timeout: timeoutMs });
      return page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true });
    })();

    const guard = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new PdfTimeoutError()), timeoutMs);
    });

    // Doppia rete: i timeout di Playwright coprono setContent/pdf, questo copre
    // anche i casi in cui il browser smette di rispondere prima (newPage, IPC).
    return await Promise.race([work, guard]);
  } finally {
    if (timer) clearTimeout(timer);
    // Chiusura "fire and forget": in timeout il context può essere appeso e
    // aspettare la sua close bloccherebbe la risposta al chiamante. Chromium
    // libera comunque le risorse alla close o alla disconnessione del browser.
    void context.close().catch((error: unknown) => {
      console.error("[pdf] chiusura context fallita:", messageOf(error));
    });
  }
}

/** Chiude il browser (shutdown graceful del sidecar). */
export async function closeBrowser(): Promise<void> {
  const browser = currentBrowser;
  currentBrowser = null;
  browserPromise = null;
  if (!browser) return;
  try {
    await browser.close();
  } catch (error: unknown) {
    console.error("[pdf] chiusura browser fallita:", messageOf(error));
  }
}

/** Messaggio di un errore sconosciuto, senza stack (i log restano leggibili). */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
