"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { PresenceSnapshot, ViewerPresence } from "@/lib/collab/presence-types";
import { keepOpenWhileVisible } from "@/lib/tab-visibility";

/**
 * Contesto React per la presenza sui documenti collaborativi (Fase 3).
 *
 * Un solo `EventSource` per tutto il sottoalbero avvolto da `PresenceProvider`
 * (es. l'intera lista note), non uno per card: evita N connessioni SSE
 * ridondanti quando la pagina renderizza decine di card, tutte interessate
 * allo stesso canale (che porta comunque la presenza di TUTTI i documenti
 * leggibili dall'utente, non solo di uno).
 */
const PresenceContext = createContext<PresenceSnapshot>({});

/** Ritardo iniziale di riconnessione dopo un errore SSE, raddoppiato ad ogni fallimento fino al tetto. */
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 15_000;

export function PresenceProvider({ children }: { children: React.ReactNode }) {
  const [snapshot, setSnapshot] = useState<PresenceSnapshot>({});
  const reconnectDelayRef = useRef(RECONNECT_BASE_MS);

  useEffect(() => {
    let source: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;

    const connect = () => {
      if (cancelled || source) return;

      source = new EventSource("/api/v1/collab/presence");

      source.onmessage = (event) => {
        // Riconnessione riuscita: resetta il backoff.
        reconnectDelayRef.current = RECONNECT_BASE_MS;
        try {
          setSnapshot(JSON.parse(event.data) as PresenceSnapshot);
        } catch {
          // Payload malformato: ignora questo evento, il prossimo tick del
          // server ne manda uno nuovo.
        }
      };

      source.onerror = () => {
        source?.close();
        source = null;
        if (cancelled) return;
        // Backoff esponenziale con tetto: evita di martellare l'endpoint se
        // il server (o il sidecar a monte) è giù per un po'.
        reconnectTimer = setTimeout(connect, reconnectDelayRef.current);
        reconnectDelayRef.current = Math.min(reconnectDelayRef.current * 2, RECONNECT_MAX_MS);
      };
    };

    // In background la connessione si chiude: alla riapertura il server
    // manda subito lo snapshot corrente.
    const disconnect = () => {
      source?.close();
      source = null;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    };

    const stop = keepOpenWhileVisible(connect, disconnect);

    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  return <PresenceContext.Provider value={snapshot}>{children}</PresenceContext.Provider>;
}

/** Elenco di chi sta attualmente visualizzando/modificando un documento collaborativo (`[]` se nessuno o fuori da un PresenceProvider). */
export function usePresence(docName: string): ViewerPresence[] {
  const snapshot = useContext(PresenceContext);
  return snapshot[docName] ?? [];
}
