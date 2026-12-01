"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { collabWsUrl } from "@/components/editor/collab-ws-url";

/**
 * Stato di raggiungibilità del sidecar di collaborazione, condiviso da tutta
 * l'app (vedi `CollabStatusProvider`):
 *
 * - "connecting": nessun esito ancora noto (primo probe non ancora risolto).
 * - "online": l'ultimo probe ha raggiunto il sidecar (handshake WS accettato).
 * - "offline": l'ultimo probe non ha raggiunto il sidecar (errore, chiusura
 *   prima dell'apertura, o timeout di connessione).
 */
export type CollabStatus = "connecting" | "online" | "offline";

/**
 * Contesto di default "connecting" (nessun provider montato): rende
 * `useCollabStatus` sempre sicuro da chiamare, anche in test o storybook che
 * non avvolgono l'albero in `CollabStatusProvider` — stesso comportamento
 * prudente del path "connecting"/sconosciuto in CollabEditor.
 */
const CollabStatusContext = createContext<CollabStatus>("connecting");

/**
 * Timeout di connessione di un singolo probe: se l'handshake WS non si apre
 * entro questa soglia lo consideriamo fallito (rete lenta/sidecar giù),
 * senza restare appesi indefinitamente su una socket che non risponde.
 */
const PROBE_CONNECT_TIMEOUT_MS = 3000;

/**
 * Intervallo tra un probe riuscito ("online") e il successivo: nessuna fretta
 * di ricontrollare, il caso comune (sidecar su, tutto ok) non deve generare
 * traffico WS continuo.
 */
const PROBE_RECHECK_ONLINE_MS = 20_000;

/**
 * Intervallo tra un probe fallito ("offline") e il successivo: più breve del
 * caso "online" così un ripristino del sidecar/proxy viene rilevato in fretta
 * (l'utente torna a poter aprire editor collaborativi senza dover ricaricare
 * la pagina).
 */
const PROBE_RETRY_OFFLINE_MS = 8_000;

/**
 * Probe di raggiungibilità del sidecar Hocuspocus, eseguito in BACKGROUND e
 * condiviso da tutta l'app (un solo probe alla volta, non uno per editor
 * aperto — a differenza del vecchio watchdog per-documento in CollabEditor).
 *
 * Perché aprire una WebSocket grezza invece di un controllo HTTP lato server:
 * Hocuspocus accetta l'upgrade WS PRIMA di qualunque autenticazione (che è un
 * passo a livello di messaggio successivo, vedi onAuthenticate in
 * services/collab/hooks.ts) — quindi il solo evento `onopen` della socket
 * grezza ci dice che il percorso reale browser→sidecar (via il reverse proxy
 * nginx su `/collab` in produzione, o `ws://localhost:<porta>` in sviluppo) è
 * raggiungibile. Un controllo lato server (es. un ping fatto dal backend
 * Next.js verso il sidecar) mancherebbe esattamente il caso che ci interessa
 * di più: un proxy `/collab` mancante o mal configurato, che il browser vede
 * ma il server no.
 *
 * Il probe non invia mai alcun messaggio applicativo e non trattiene la
 * socket: appena sappiamo l'esito la chiudiamo, per non tenere una
 * connessione (e relativa voce nei log del sidecar) aperta inutilmente.
 */
export function CollabStatusProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<CollabStatus>("connecting");

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let connectTimeout: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket | null = null;

    function scheduleNext(delayMs: number) {
      if (cancelled) return;
      retryTimer = setTimeout(runProbe, delayMs);
    }

    function runProbe() {
      if (cancelled) return;

      // Guardia "un solo esito per tentativo": onopen/onerror/onclose/timeout
      // possono in teoria correre più volte per la stessa socket (es. onclose
      // arriva anche dopo la close() volontaria che facciamo in `settle`) —
      // senza questa guardia rischieremmo doppie schedulazioni del probe
      // successivo.
      let settled = false;

      function settle(next: CollabStatus, nextDelayMs: number) {
        if (settled) return;
        settled = true;

        if (connectTimeout) clearTimeout(connectTimeout);
        if (socket) {
          // Stacchiamo gli handler prima di chiudere: la close() volontaria
          // qui sotto genera comunque un evento "close" sulla socket, che non
          // deve rientrare in questa stessa `settle` (già eseguita).
          socket.onopen = null;
          socket.onerror = null;
          socket.onclose = null;
          try {
            socket.close();
          } catch {
            // Chiusura best-effort: se la socket è già in uno stato che non
            // permette close() non c'è nulla da fare, l'esito è comunque
            // già deciso sopra.
          }
          socket = null;
        }

        if (!cancelled) setStatus(next);
        scheduleNext(nextDelayMs);
      }

      try {
        socket = new WebSocket(collabWsUrl());
      } catch {
        // Costruzione della WebSocket fallita/bloccata (es. CSP, ambiente
        // senza supporto): trattato come "offline", stesso trattamento di un
        // handshake fallito.
        settle("offline", PROBE_RETRY_OFFLINE_MS);
        return;
      }

      connectTimeout = setTimeout(() => settle("offline", PROBE_RETRY_OFFLINE_MS), PROBE_CONNECT_TIMEOUT_MS);

      socket.onopen = () => settle("online", PROBE_RECHECK_ONLINE_MS);
      // onerror precede sempre onclose per una socket mai aperta (spec
      // WebSocket): entrambi mappati sullo stesso esito "offline", la
      // guardia `settled` evita che il secondo faccia qualcosa.
      socket.onerror = () => settle("offline", PROBE_RETRY_OFFLINE_MS);
      socket.onclose = () => settle("offline", PROBE_RETRY_OFFLINE_MS);
    }

    runProbe();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (connectTimeout) clearTimeout(connectTimeout);
      if (socket) {
        socket.onopen = null;
        socket.onerror = null;
        socket.onclose = null;
        try {
          socket.close();
        } catch {
          // Best-effort, vedi sopra.
        }
      }
    };
    // Solo al mount/unmount: il probe vive per tutta la vita dell'app (un
    // solo provider, montato una volta nel layout dashboard), nessuna dipendenza
    // da rivalutare.
  }, []);

  return <CollabStatusContext.Provider value={status}>{children}</CollabStatusContext.Provider>;
}

/** Stato corrente di raggiungibilità del sidecar di collaborazione (vedi `CollabStatusProvider`). */
export function useCollabStatus(): CollabStatus {
  return useContext(CollabStatusContext);
}
