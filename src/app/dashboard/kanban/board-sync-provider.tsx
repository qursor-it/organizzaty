"use client";

import { useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { keepOpenWhileVisible } from "@/lib/tab-visibility";

/**
 * Sincronizzazione realtime della board: apre un canale SSE
 * (`/api/v1/board/events?workspace=<id>`, relay del sidecar collab) e, quando la
 * revisione del workspace aumenta (una mutazione fatta da chiunque), fa
 * `router.refresh()` — così chi guarda la board vede l'aggiornamento senza
 * ricaricare. Non renderizza nulla.
 *
 * Il primo messaggio è solo il baseline (nessun refresh). `deferWhile` permette
 * di rimandare il refresh mentre l'utente sta trascinando (per non strappare la
 * card/colonna): il refresh differito viene rieseguito appena il drag finisce.
 *
 * `onExpectOwnBumpReady` espone `expectOwnBump()`: chi muove/modifica un task
 * la chiama subito prima di lanciare la propria mutation, così quando arriva
 * il bump SSE che è l'eco di quella stessa mutation non serve un altro
 * `router.refresh()` — l'UI è già stata aggiornata in modo ottimistico. Vedi
 * il commento su `expectOwnBump` per le garanzie (mai un aggiornamento perso,
 * al più un refresh di troppo).
 *
 * Degrado grazioso: se il sidecar è irraggiungibile il canale semplicemente non
 * riceve eventi (la board resta usabile, solo senza sync live).
 */

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 15_000;
const REFRESH_DEBOUNCE_MS = 300;
const FLUSH_INTERVAL_MS = 500;
/** Finestra entro cui un bump combaciante è considerato l'eco della propria
 *  mutation. Oltre, si tratta come una modifica arrivata da altrove. */
const EXPECT_OWN_BUMP_GRACE_MS = 2000;

export function BoardSyncProvider({
  workspaceId,
  deferWhile,
  onExpectOwnBumpReady,
}: {
  workspaceId: string;
  deferWhile?: () => boolean;
  onExpectOwnBumpReady?: (expectOwnBump: () => void) => void;
}) {
  const router = useRouter();
  // Ref sempre aggiornato: così l'effect non si ri-sottoscrive quando cambia la
  // closure `deferWhile` (che legge i ref del drag a ogni render).
  const deferRef = useRef(deferWhile);
  deferRef.current = deferWhile;

  // "Armato" = il prossimo bump, se combacia esattamente con la revisione
  // attesa (lastRev + 1), è trattato come la propria mutation e non
  // rifà il refresh. Un bump che salta oltre (un'altra mutation, propria o
  // altrui, coalescente nello stesso long-poll) fa comunque refresh: non si
  // perde mai un aggiornamento altrui, nel peggiore dei casi se ne fa uno di
  // troppo. Si disarma da solo al primo bump consumato o dopo la finestra di
  // grazia, quale dei due arriva prima.
  const armedRef = useRef(false);
  const armTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const expectOwnBump = useCallback(() => {
    armedRef.current = true;
    if (armTimerRef.current) clearTimeout(armTimerRef.current);
    armTimerRef.current = setTimeout(() => {
      armedRef.current = false;
    }, EXPECT_OWN_BUMP_GRACE_MS);
  }, []);

  useEffect(() => {
    onExpectOwnBumpReady?.(expectOwnBump);
    return () => {
      if (armTimerRef.current) clearTimeout(armTimerRef.current);
    };
  }, [onExpectOwnBumpReady, expectOwnBump]);

  useEffect(() => {
    let source: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    let lastRev: number | null = null;
    let pending = false;
    let reconnectDelay = RECONNECT_BASE_MS;

    const doRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        if (!cancelled) router.refresh();
      }, REFRESH_DEBOUNCE_MS);
    };

    const connect = () => {
      if (cancelled || source || typeof EventSource === "undefined") return;
      source = new EventSource(
        `/api/v1/board/events?workspace=${encodeURIComponent(workspaceId)}`,
      );
      source.onmessage = (event) => {
        reconnectDelay = RECONNECT_BASE_MS;
        const rev = Number(event.data);
        if (!Number.isFinite(rev)) return;
        if (lastRev === null) {
          lastRev = rev; // baseline all'apertura: nessun refresh
          return;
        }
        if (rev <= lastRev) return;
        const isOwnEcho = armedRef.current && rev === lastRev + 1;
        lastRev = rev;
        if (isOwnEcho) {
          armedRef.current = false;
          if (armTimerRef.current) clearTimeout(armTimerRef.current);
          return;
        }
        if (deferRef.current?.()) {
          pending = true; // drag in corso: rimanda
          return;
        }
        doRefresh();
      };
      source.onerror = () => {
        source?.close();
        source = null;
        if (cancelled) return;
        reconnectTimer = setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS);
      };
    };

    // In background la connessione si chiude. `lastRev` sopravvive: se la
    // board è cambiata nel frattempo, la baseline della nuova connessione è
    // più alta e fa il refresh.
    const disconnect = () => {
      source?.close();
      source = null;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    };

    // Esegue il refresh differito non appena il drag termina.
    const flushTimer = setInterval(() => {
      if (pending && !deferRef.current?.()) {
        pending = false;
        doRefresh();
      }
    }, FLUSH_INTERVAL_MS);

    const stop = keepOpenWhileVisible(connect, disconnect);

    return () => {
      cancelled = true;
      stop();
      if (refreshTimer) clearTimeout(refreshTimer);
      clearInterval(flushTimer);
    };
  }, [workspaceId, router]);

  return null;
}
