/**
 * Semaforo in-process con coda limitata.
 *
 * Chromium è la risorsa costosa del sidecar (CPU + RAM per ogni pagina aperta):
 * senza un tetto, N richieste concorrenti aprono N pagine e fanno andare il
 * container in OOM. Qui le richieste oltre `maxConcurrency` aspettano in coda;
 * oltre `maxQueue` vengono rifiutate subito (`QueueFullError` → 503 lato server)
 * invece di accumularsi in attesa di un timeout che arriverebbe comunque.
 */

/** Coda piena: il chiamante deve riprovare più tardi (503, non 500). */
export class QueueFullError extends Error {
  constructor(message = "coda di rendering piena") {
    super(message);
    this.name = "QueueFullError";
  }
}

export interface Semaphore {
  /** Esegue `task` rispettando concorrenza e coda. Lancia QueueFullError se la coda è piena. */
  run<T>(task: () => Promise<T>): Promise<T>;
  /** Stato corrente (per i log strutturati delle richieste). */
  stats(): { active: number; queued: number };
}

export function createSemaphore(maxConcurrency: number, maxQueue: number): Semaphore {
  let active = 0;
  const waiting: Array<() => void> = [];

  async function acquire(): Promise<void> {
    if (active < maxConcurrency) {
      active += 1;
      return;
    }
    if (waiting.length >= maxQueue) {
      throw new QueueFullError();
    }
    // Chi aspetta NON incrementa `active` al risveglio: lo slot gli viene
    // passato direttamente da release() (vedi sotto), altrimenti tra la
    // release e il risveglio del waiter una richiesta nuova potrebbe infilarsi
    // nello slot libero e superare maxConcurrency.
    await new Promise<void>((resolve) => waiting.push(resolve));
  }

  function release(): void {
    const next = waiting.shift();
    if (next) {
      next();
    } else {
      active -= 1;
    }
  }

  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      await acquire();
      try {
        return await task();
      } finally {
        release();
      }
    },
    stats: () => ({ active, queued: waiting.length }),
  };
}
