/**
 * Store in-memory delle revisioni per-topic del sidecar (sincronizzazione
 * realtime "leggera" della board, non co-editing CRDT).
 *
 * A ogni mutazione rilevante l'app fa `POST /publish { topic }` (vedi
 * hooks.ts::onRequest), che incrementa il contatore del topic. Il relay SSE
 * dell'app (`/api/v1/board/events`) poll-a `GET /revisions?topic=...` e inoltra
 * al browser solo quando il numero cambia: il client allora fa `router.refresh()`.
 *
 * Vive interamente in memoria di processo (come lo store di presenza): coerente
 * con l'architettura single-replica del sidecar. Si azzera ai riavvii — non è la
 * fonte di verità di nulla di persistente, solo un "epoch" monotono per topic.
 * Scalare a più repliche richiederebbe una sorgente condivisa (Redis), fuori scope.
 *
 * La chiave `topic` è una stringa libera decisa dall'app (es. `workspace:<id>`):
 * il sidecar non la interpreta.
 */

const revisionByTopic = new Map<string, number>();

/**
 * Waiter di long-poll: una richiesta `/revisions/wait` appesa in attesa che la
 * revisione del topic superi `since`. Alla `bumpRevision` tutti i waiter del
 * topic vengono risolti all'istante (push, nessun poll) — vedi board/events route.
 */
interface Waiter {
  resolve: (rev: number) => void;
  timer: ReturnType<typeof setTimeout>;
}
const waitersByTopic = new Map<string, Set<Waiter>>();

/** Incrementa e ritorna la nuova revisione del topic, risvegliando i waiter. */
export function bumpRevision(topic: string): number {
  const next = (revisionByTopic.get(topic) ?? 0) + 1;
  revisionByTopic.set(topic, next);
  const waiters = waitersByTopic.get(topic);
  if (waiters) {
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.resolve(next);
    }
    waiters.clear();
  }
  return next;
}

/**
 * Long-poll: risolve appena la revisione del topic supera `since` (push
 * immediato), oppure con la revisione corrente allo scadere di `timeoutMs`
 * (heartbeat, così il relay può ri-emettere la richiesta e tenere viva la
 * connessione).
 */
export function waitForChange(
  topic: string,
  since: number,
  timeoutMs: number,
): Promise<number> {
  const current = getRevision(topic);
  if (current > since) return Promise.resolve(current);
  return new Promise((resolve) => {
    const waiter: Waiter = {
      resolve,
      timer: setTimeout(() => {
        waitersByTopic.get(topic)?.delete(waiter);
        resolve(getRevision(topic));
      }, timeoutMs),
    };
    let set = waitersByTopic.get(topic);
    if (!set) {
      set = new Set();
      waitersByTopic.set(topic, set);
    }
    set.add(waiter);
  });
}

/** Revisione corrente del topic (0 se mai pubblicato). */
export function getRevision(topic: string): number {
  return revisionByTopic.get(topic) ?? 0;
}

/** Istantanea di tutte le revisioni note (topic → numero). */
export function getRevisions(): Record<string, number> {
  return Object.fromEntries(revisionByTopic);
}
