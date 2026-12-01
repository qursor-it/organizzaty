/**
 * Relay SSE generico verso il sidecar collab: dato un topic, apre uno stream
 * che manda subito la revisione corrente (baseline, nessun refresh atteso dal
 * client) e poi inoltra ogni bump successivo tramite long-poll (`GET
 * /revisions/wait?topic=...&since=...`, si sblocca all'istante quando la
 * revisione cambia o dopo l'heartbeat lato sidecar ~25s). Su errore/sidecar
 * irraggiungibile applica un backoff fisso prima di ritentare il long-poll,
 * per non ciclare a vuoto.
 *
 * Estratto da `src/app/api/v1/board/events/route.ts` (comportamento invariato)
 * e riusato anche da `src/app/api/v1/notifications/events/route.ts`. Ogni
 * route resta responsabile di:
 * - `export const dynamic = "force-dynamic"` nel proprio file (config di
 *   route segment: deve stare letteralmente nel file della route per essere
 *   staticamente analizzabile da Next.js, non è ri-esportabile da qui);
 * - la propria autorizzazione PRIMA di chiamare `createSseRelayResponse`
 *   (qui il topic è già considerato autorizzato).
 */

import { requireUser, type CurrentUser } from "@/lib/auth";

/** Pausa dopo un errore/sidecar-giù per non ciclare a vuoto sul long-poll. */
const ERROR_BACKOFF_MS = 2000;

/**
 * Intervallo del keepalive: sotto il `proxy_read_timeout` di default di nginx
 * (60s), oltre il quale uno stream senza byte viene chiuso e il client si
 * riconnette rifacendo auth e query.
 */
const KEEPALIVE_MS = 25_000;

/** Timeout della richiesta di baseline al sidecar: senza, uno stream resta muto per sempre. */
const BASELINE_TIMEOUT_MS = 5000;

/**
 * Scrive un commento SSE (`: ping`, ignorato da EventSource) ogni
 * `KEEPALIVE_MS` finché non si chiama la funzione restituita. Serve a tutti gli
 * stream che possono restare in silenzio a lungo (revisione ferma, presenza
 * invariata, sidecar giù).
 */
export function startSseKeepalive(
  controller: ReadableStreamDefaultController<Uint8Array>,
): () => void {
  const ping = new TextEncoder().encode(": ping\n\n");
  const timer = setInterval(() => {
    try {
      controller.enqueue(ping);
    } catch {
      // Controller già chiuso (client disconnesso): cancel() sta pulendo.
    }
  }, KEEPALIVE_MS);
  return () => clearInterval(timer);
}

function collabEnv(): { base: string; secret: string } | null {
  const base = process.env.COLLAB_INTERNAL_URL;
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  return base && secret ? { base, secret } : null;
}

/** Revisione corrente immediata del topic (baseline), o null se irraggiungibile. */
async function fetchRevision(topic: string, signal: AbortSignal): Promise<number | null> {
  const env = collabEnv();
  if (!env) return null;
  try {
    const res = await fetch(`${env.base}/revisions?topic=${encodeURIComponent(topic)}`, {
      headers: { "x-collab-secret": env.secret },
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(BASELINE_TIMEOUT_MS)]),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, number>;
    return typeof data[topic] === "number" ? data[topic] : 0;
  } catch {
    return null;
  }
}

/**
 * Long-poll: si sblocca appena la revisione supera `since` (push istantaneo dal
 * sidecar), o dopo l'heartbeat lato sidecar (~25s). Ritorna null se il sidecar è
 * irraggiungibile o la richiesta viene abortita (chiusura dello stream).
 */
async function waitRevision(
  topic: string,
  since: number,
  signal: AbortSignal,
): Promise<number | null> {
  const env = collabEnv();
  if (!env) return null;
  try {
    const res = await fetch(
      `${env.base}/revisions/wait?topic=${encodeURIComponent(topic)}&since=${since}`,
      { headers: { "x-collab-secret": env.secret }, cache: "no-store", signal },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, number>;
    return typeof data[topic] === "number" ? data[topic] : since;
  } catch {
    return null;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Costruisce la `Response` SSE per un topic già autorizzato: baseline
 * immediato + loop di long-poll con backoff su errore, cleanup su abort
 * (`cancel()` dello stream, invocato quando il client chiude la connessione).
 */
export function createSseRelayResponse(topic: string): Response {
  const encoder = new TextEncoder();
  let closed = false;
  const abort = new AbortController();
  let stopKeepalive: (() => void) | undefined;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      stopKeepalive = startSseKeepalive(controller);

      const send = (rev: number) => {
        try {
          controller.enqueue(encoder.encode(`data: ${rev}\n\n`));
        } catch {
          // Controller già chiuso (client disconnesso): cancel() sta pulendo.
        }
      };

      // Baseline immediato: il primo messaggio non provoca refresh lato client.
      let lastRev = (await fetchRevision(topic, abort.signal)) ?? 0;
      if (closed) return;
      send(lastRev);

      // Loop di long-poll: si risveglia all'istante quando la revisione cambia.
      while (!closed) {
        const rev = await waitRevision(topic, lastRev, abort.signal);
        if (closed) break;
        if (rev === null) {
          await delay(ERROR_BACKOFF_MS); // sidecar giù: evita di ciclare a vuoto
          continue;
        }
        if (rev > lastRev) {
          lastRev = rev;
          send(rev);
        } else if (rev < lastRev) {
          // Regressione: il sidecar è ripartito e lo store in-memory delle
          // revisioni è ripartito da 0 (services/collab/revisions.ts). Senza
          // questo ramo i bump post-riavvio (1, 2, 3…) resterebbero
          // "inghiottiti" dal guard `rev > lastRev` finché il contatore non
          // ripassa il vecchio valore. Trattarla come reset: nuova baseline
          // + inoltro al client (per la board un `router.refresh()` in più
          // è innocuo, per la campanella vedi `useNotificationsLive`).
          lastRev = rev;
          send(rev);
        }
        // rev === lastRev → heartbeat del sidecar: rientra nel long-poll.
      }
    },
    cancel() {
      closed = true;
      stopKeepalive?.();
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    },
  });
}

/**
 * Esegue un handler SSE dopo aver autenticato l'utente. Gli endpoint SSE
 * aprono uno stream a mano e non passano da `handleApiError`: senza questo
 * wrapper un `UnauthorizedError` (utente non loggato) risalirebbe non gestito e
 * Next risponderebbe con un 500 generico invece di un 401 pulito. L'auth resta
 * comunque enforced — qui se ne normalizza solo la risposta.
 */
export async function withSseAuth(
  handler: (user: CurrentUser) => Promise<Response> | Response,
): Promise<Response> {
  let user: CurrentUser;
  try {
    user = await requireUser();
  } catch {
    return new Response("unauthorized", { status: 401 });
  }
  // Un flusso di eventi puo' segnare cose come lette e non serve a chi legge soltanto.
  if (user.via === "support") return new Response("forbidden", { status: 403 });
  return handler(user);
}
