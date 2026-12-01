import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { isAuthorized, requirePdfSecret } from "./auth";
import { closeBrowser, isBrowserReady, messageOf, PdfTimeoutError, renderPdf } from "./browser";
import { createSemaphore, QueueFullError } from "./semaphore";

/**
 * Entrypoint del sidecar PDF (Fase 5a dell'editor preventivi).
 *
 * Processo Node standalone separato dall'app Next.js, come il sidecar collab
 * (vedi services/collab/index.ts): Chromium non gira nell'immagine dell'app —
 * vive qui, in un container Debian dedicato (Playwright non supporta musl/Alpine,
 * vedi stage `pdf` nel Dockerfile di root).
 *
 * Contratto, volutamente minimo: HTML autocontenuto dentro, PDF A4 fuori.
 *   POST /render   { html }  → application/pdf      (header x-pdf-secret)
 *   GET  /healthz            → { status, browser }  (nessun secret: healthcheck Docker)
 *
 * L'header `x-pdf-secret` porta `PDF_INTERNAL_SECRET`, segreto DEDICATO a
 * questo canale: qui non arriva più `AUTH_SECRET` (vedi ./auth.ts).
 *
 * Nessun import da src/: il sidecar non conosce il dominio, non tocca il DB e
 * non ha bisogno del build dell'app. L'unica dipendenza è playwright-core.
 */

const port = Number(process.env.PDF_PORT ?? 4367);

/** Rendering in parallelo consentiti: oltre, si accoda (vedi semaphore.ts). */
const maxConcurrency = Number(process.env.PDF_MAX_CONCURRENCY ?? 2);

/**
 * Tetto della coda d'attesa: con concorrenza 2 e ~2s a documento, 10 in coda
 * significa già ~10s di attesa per l'ultimo. Oltre è meglio un 503 immediato,
 * che il chiamante può ritentare, di una richiesta che scade in silenzio.
 */
const maxQueue = Number(process.env.PDF_MAX_QUEUE ?? 10);

/** Tempo massimo per un singolo documento (setContent + pdf). */
const timeoutMs = Number(process.env.PDF_TIMEOUT_MS ?? 30_000);

/**
 * Cap sul body della POST /render: un documento preventivo con immagini in
 * data-URI resta ampiamente sotto, ma senza tetto un client potrebbe far
 * crescere la memoria del sidecar prima di qualsiasi validazione.
 */
const MAX_BODY_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Segreto del canale app → sidecar, letto una volta all'avvio: senza, il
 * processo non parte (vedi ./auth.ts per il perché sia dedicato e non
 * `AUTH_SECRET`). Nessun controllo sul valore di default compromesso come nel
 * sidecar collab: `PDF_INTERNAL_SECRET` nasce con questo fix e non è mai
 * finito in un file versionato.
 */
function readSecretOrDie(): string {
  try {
    return requirePdfSecret();
  } catch (error: unknown) {
    console.error(`[pdf] avvio del sidecar rifiutato: ${messageOf(error)}`);
    process.exit(1);
  }
}

const internalSecret = readSecretOrDie();

const semaphore = createSemaphore(maxConcurrency, maxQueue);

/** Body troppo grande: tradotto in 413. */
class BodyTooLargeError extends Error {}

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
  });
  response.end(body);
}

/** Legge il body della richiesta con tetto dimensionale. */
function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        // `pause` e non `destroy`: smettiamo di leggere ma la connessione resta
        // viva il tempo di mandare il 413 (con destroy il client vedrebbe solo
        // una connessione chiusa). Node chiude poi il socket da sé, visto che
        // il body non è stato consumato.
        request.pause();
        reject(new BodyTooLargeError("body troppo grande"));
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

/** Estrae e valida l'unico campo del contratto: `html`, stringa non vuota. */
function parseHtml(body: Buffer): string {
  const parsed: unknown = JSON.parse(body.toString("utf8"));
  const html =
    parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>).html : undefined;
  if (typeof html !== "string" || html.trim() === "") {
    throw new Error("campo html mancante o non valido");
  }
  return html;
}

async function handleRender(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const startedAt = Date.now();
  let html: string;
  try {
    html = parseHtml(await readBody(request));
  } catch (error: unknown) {
    if (error instanceof BodyTooLargeError) {
      console.warn(`[pdf] render rifiutato: body oltre ${MAX_BODY_BYTES} byte`);
      sendJson(response, 413, { error: "payload too large" });
      return;
    }
    console.warn(`[pdf] render rifiutato: ${messageOf(error)}`);
    sendJson(response, 400, { error: "bad request" });
    return;
  }

  const { queued } = semaphore.stats();
  try {
    const pdf = await semaphore.run(() => renderPdf(html, timeoutMs));
    response.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Length": pdf.length,
    });
    response.end(pdf);
    console.log(
      `[pdf] render ok byte=${pdf.length} html=${html.length} ms=${Date.now() - startedAt} coda=${queued}`,
    );
  } catch (error: unknown) {
    if (error instanceof QueueFullError) {
      console.warn(`[pdf] render rifiutato: coda piena (max ${maxQueue})`);
      sendJson(response, 503, { error: "busy" });
      return;
    }
    if (error instanceof PdfTimeoutError) {
      console.error(`[pdf] render in timeout dopo ${timeoutMs}ms html=${html.length}`);
      sendJson(response, 504, { error: "render timeout" });
      return;
    }
    // Errore inatteso: dettaglio nei log del sidecar, al chiamante solo un 500
    // generico (mai stack trace o messaggi interni, vedi CLAUDE.md).
    console.error(`[pdf] render fallito: ${messageOf(error)}`);
    sendJson(response, 500, { error: "render failed" });
  }
}

function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? "/", "http://internal");
  const path = url.pathname;

  // Healthcheck del container: nessun secret e nessun avvio del browser (un
  // container appena partito è sano anche prima del primo render); riporta però
  // se Chromium è su, così i log dicono quando è stato riavviato.
  if (path === "/healthz" && request.method === "GET") {
    sendJson(response, 200, { status: "ok", browser: isBrowserReady() ? "up" : "down" });
    return Promise.resolve();
  }

  if (!isAuthorized(request.headers, internalSecret)) {
    sendJson(response, 401, { error: "unauthorized" });
    return Promise.resolve();
  }

  if (path === "/render" && request.method === "POST") {
    return handleRender(request, response);
  }

  sendJson(response, 404, { error: "not found" });
  return Promise.resolve();
}

const server = createServer((request, response) => {
  void handle(request, response).catch((error: unknown) => {
    console.error(`[pdf] errore non gestito: ${messageOf(error)}`);
    if (!response.headersSent) sendJson(response, 500, { error: "internal error" });
    else response.end();
  });
});

server.listen(port, () => {
  console.log(
    `[pdf] sidecar in ascolto sulla porta ${port} concorrenza=${maxConcurrency} coda=${maxQueue} timeout=${timeoutMs}ms`,
  );
});

server.on("error", (error: unknown) => {
  console.error(`[pdf] avvio del sidecar fallito: ${messageOf(error)}`);
  process.exit(1);
});

/**
 * Shutdown graceful: smette di accettare connessioni, chiude Chromium (senza,
 * il processo del browser resterebbe orfano) e esce. Il timer di sicurezza
 * evita che una richiesta appesa tenga in piedi il container oltre il grace
 * period di Docker.
 */
let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[pdf] ${signal} ricevuto: chiusura in corso`);
  const force = setTimeout(() => process.exit(0), 10_000);
  force.unref();
  server.close(() => {
    void closeBrowser().then(() => {
      clearTimeout(force);
      process.exit(0);
    });
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
