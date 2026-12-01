"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Drag & drop delle righe planner, stesso pattern hand-rolled di
 * kanban-board/note-board: long-press su touch (250ms, annullato dallo
 * scroll), soglia di movimento su mouse, ghost che segue il puntatore,
 * bersagli risolti con elementFromPoint sui data-attribute. In più:
 * auto-scroll ai bordi del contenitore verticale (la settimana è più alta
 * del viewport, i giorni lontani si raggiungono trascinando verso il bordo).
 */
const LONG_PRESS_MS = 250;
const MOUSE_DRAG_THRESHOLD = 6;
const TOUCH_SCROLL_CANCEL = 10;
const EDGE_ZONE_PX = 56;
const EDGE_MAX_SPEED = 16;

export interface PlannerDragState {
  taskId: string;
  title: string;
}

function sectionKeyAtPoint(x: number, y: number): string | null {
  const el = document.elementFromPoint(x, y);
  return el?.closest("[data-day-key]")?.getAttribute("data-day-key") ?? null;
}

export function usePlannerDrag({
  onDrop,
  onTap,
}: {
  /** Rilascio su una sezione (key "" = "Senza data"); y serve per l'indice di inserimento. */
  onDrop: (taskId: string, sectionKey: string, y: number) => void;
  /** Tocco/click senza trascinamento (usato per l'edit inline del titolo). */
  onTap: (taskId: string) => void;
}) {
  const [drag, setDrag] = useState<PlannerDragState | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);
  const dragPosRef = useRef({ x: 0, y: 0 });
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const dragRef = useRef<{
    taskId: string;
    title: string;
    startX: number;
    startY: number;
    isTouch: boolean;
    pickedUp: boolean;
    canceled: boolean;
    timer: number | null;
  } | null>(null);

  const moveGhostTo = useCallback((x: number, y: number) => {
    dragPosRef.current = { x, y };
    if (ghostRef.current) {
      ghostRef.current.style.left = `${x - 110}px`;
      ghostRef.current.style.top = `${y - 18}px`;
    }
  }, []);

  const stopAutoScroll = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
  }, []);

  const startAutoScroll = useCallback(() => {
    if (rafRef.current !== null) return;
    // Ogni bordo si "arma" solo quando il puntatore ne sta FUORI: se il drag
    // parte da una riga già dentro la zona (es. "Senza data" in fondo allo
    // schermo) il contenuto non scivola via sotto il dito appena si preme.
    let topArmed = false;
    let bottomArmed = false;
    // Il contenitore non cambia durante un drag: una sola query DOM, non una
    // per frame del loop rAF.
    const container = document.querySelector<HTMLElement>("[data-planner-scroll]");
    const step = () => {
      if (container) {
        const rect = container.getBoundingClientRect();
        const { y } = dragPosRef.current;
        const inTop = y < rect.top + EDGE_ZONE_PX;
        const inBottom = y > rect.bottom - EDGE_ZONE_PX;
        if (!inTop) topArmed = true;
        if (!inBottom) bottomArmed = true;
        if (inTop && topArmed) {
          const f = Math.min(1, (rect.top + EDGE_ZONE_PX - y) / EDGE_ZONE_PX);
          container.scrollTop -= EDGE_MAX_SPEED * f;
        } else if (inBottom && bottomArmed) {
          const f = Math.min(1, (y - (rect.bottom - EDGE_ZONE_PX)) / EDGE_ZONE_PX);
          container.scrollTop += EDGE_MAX_SPEED * f;
        }
      }
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  }, []);

  useEffect(() => stopAutoScroll, [stopAutoScroll]);

  const onRowPointerDown = useCallback(
    (e: React.PointerEvent, task: { id: string; title: string }) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const isTouch = e.pointerType !== "mouse";
      const d = {
        taskId: task.id,
        title: task.title,
        startX: e.clientX,
        startY: e.clientY,
        isTouch,
        pickedUp: false,
        canceled: false,
        timer: null as number | null,
      };
      dragRef.current = d;

      const pickUp = (x: number, y: number) => {
        d.pickedUp = true;
        if (isTouch && typeof navigator !== "undefined" && navigator.vibrate) {
          navigator.vibrate(10);
        }
        dragPosRef.current = { x, y };
        setOverKey(sectionKeyAtPoint(x, y));
        setDrag({ taskId: d.taskId, title: d.title });
        startAutoScroll();
      };

      if (isTouch) {
        d.timer = window.setTimeout(() => {
          d.timer = null;
          if (!d.canceled) pickUp(d.startX, d.startY);
        }, LONG_PRESS_MS);
      }

      const handleMove = (ev: PointerEvent) => {
        const cur = dragRef.current;
        if (!cur) return;
        const dist = Math.hypot(ev.clientX - cur.startX, ev.clientY - cur.startY);
        if (!cur.pickedUp) {
          if (cur.isTouch) {
            // Movimento prima del long-press = scroll: annulla il pickup.
            if (dist > TOUCH_SCROLL_CANCEL && cur.timer) {
              cur.canceled = true;
              clearTimeout(cur.timer);
              cur.timer = null;
            }
            return; // lascia scorrere nativamente
          }
          if (dist < MOUSE_DRAG_THRESHOLD) return;
          cur.pickedUp = true;
          ev.preventDefault();
          dragPosRef.current = { x: ev.clientX, y: ev.clientY };
          setOverKey(sectionKeyAtPoint(ev.clientX, ev.clientY));
          setDrag({ taskId: cur.taskId, title: cur.title });
          startAutoScroll();
          return;
        }
        ev.preventDefault();
        setOverKey(sectionKeyAtPoint(ev.clientX, ev.clientY));
        moveGhostTo(ev.clientX, ev.clientY);
      };

      const handleUp = (ev: PointerEvent) => {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleUp);
        const cur = dragRef.current;
        dragRef.current = null;
        if (cur?.timer) clearTimeout(cur.timer);
        stopAutoScroll();
        setDrag(null);
        setOverKey(null);
        if (!cur) return;
        if (cur.pickedUp) {
          const section = sectionKeyAtPoint(ev.clientX, ev.clientY);
          if (section !== null) onDrop(cur.taskId, section, ev.clientY);
          // Rilascio fuori da ogni sezione: drag annullato.
        } else if (!cur.canceled) {
          onTap(cur.taskId);
        }
      };

      window.addEventListener("pointermove", handleMove, { passive: false });
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleUp);
    },
    [onDrop, onTap, moveGhostTo, startAutoScroll, stopAutoScroll],
  );

  return { drag, overKey, ghostRef, dragPosRef, onRowPointerDown };
}
