"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";

/** Fascia sensibile ai bordi (px) e velocità massima di scorrimento (px per frame). */
const EDGE_PX = 96;
const MAX_SPEED = 22;

function speedFor(distanceIntoEdge: number): number {
  // Rampa lineare: appena dentro la fascia si scorre piano, sul bordo al massimo.
  const t = Math.min(Math.max(distanceIntoEdge / EDGE_PX, 0), 1);
  return Math.ceil(t * MAX_SPEED);
}

/**
 * Scorrimento orizzontale automatico quando, durante un trascinamento, il
 * puntatore si avvicina al bordo del contenitore: senza, per portare una card
 * su una colonna fuori schermo bisogna lasciarla, scorrere e riprenderla.
 *
 * `onScroll` viene richiamata dopo ogni passo con l'ultima posizione nota del
 * puntatore: mentre si scorre il puntatore è fermo, quindi nessun `pointermove`
 * arriva e senza questo richiamo l'evidenziazione della colonna sotto il dito
 * resterebbe quella di prima.
 */
export function useEdgeAutoScroll(
  ref: RefObject<HTMLElement | null>,
  onScroll?: (x: number, y: number) => void,
) {
  const speedRef = useRef(0);
  const pointerRef = useRef({ x: 0, y: 0 });
  const rafRef = useRef<number | null>(null);
  const onScrollRef = useRef(onScroll);
  onScrollRef.current = onScroll;

  const step = useCallback(() => {
    const el = ref.current;
    if (!el || speedRef.current === 0) {
      rafRef.current = null;
      return;
    }
    const before = el.scrollLeft;
    el.scrollLeft += speedRef.current;
    // Arrivati a fondo corsa non c'è più niente da scorrere: fermarsi evita di
    // richiamare `onScroll` a vuoto a ogni frame.
    if (el.scrollLeft !== before) {
      onScrollRef.current?.(pointerRef.current.x, pointerRef.current.y);
    }
    rafRef.current = requestAnimationFrame(step);
  }, [ref]);

  /** Da chiamare a ogni `pointermove` mentre il trascinamento è attivo. */
  const update = useCallback(
    (x: number, y: number) => {
      pointerRef.current = { x, y };
      const el = ref.current;
      if (!el) return;
      const { left, right } = el.getBoundingClientRect();
      speedRef.current =
        x < left + EDGE_PX
          ? -speedFor(left + EDGE_PX - x)
          : x > right - EDGE_PX
            ? speedFor(x - (right - EDGE_PX))
            : 0;
      if (speedRef.current !== 0 && rafRef.current === null) {
        rafRef.current = requestAnimationFrame(step);
      }
    },
    [ref, step],
  );

  const stop = useCallback(() => {
    speedRef.current = 0;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  useEffect(() => stop, [stop]);

  return { update, stop };
}
