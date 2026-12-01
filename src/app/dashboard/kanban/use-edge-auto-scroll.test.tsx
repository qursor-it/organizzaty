// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { createRef } from "react";
import { useEdgeAutoScroll } from "./use-edge-auto-scroll";

/**
 * Contenitore finto largo 1000px (da x=0 a x=1000) con contenuto scorrevole.
 * jsdom non fa layout: rect e scrollLeft vanno simulati a mano.
 */
function contenitore(scrollLeft = 500) {
  const el = document.createElement("div");
  el.getBoundingClientRect = () =>
    ({ left: 0, right: 1000, top: 0, bottom: 800, width: 1000, height: 800 }) as DOMRect;
  let corrente = scrollLeft;
  Object.defineProperty(el, "scrollLeft", {
    get: () => corrente,
    // Limiti di corsa: [0, 2000], come un contenitore con contenuto largo 3000.
    set: (v: number) => {
      corrente = Math.min(Math.max(v, 0), 2000);
    },
    configurable: true,
  });
  const ref = createRef<HTMLDivElement>();
  (ref as { current: HTMLElement }).current = el;
  return { el, ref };
}

/** Avanza N frame di animazione. */
async function frames(n: number) {
  for (let i = 0; i < n; i++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16);
    });
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  // requestAnimationFrame in jsdom non è pilotato dai fake timer: lo si mappa
  // su setTimeout così i frame avanzano con l'orologio finto.
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) =>
    setTimeout(() => cb(performance.now()), 16) as unknown as number,
  );
  vi.stubGlobal("cancelAnimationFrame", (id: number) =>
    clearTimeout(id as unknown as NodeJS.Timeout),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("scorrimento ai bordi", () => {
  it("al centro non scorre", async () => {
    const { el, ref } = contenitore();
    const { result } = renderHook(() => useEdgeAutoScroll(ref));

    act(() => result.current.update(500, 300));
    await frames(5);

    expect(el.scrollLeft).toBe(500);
  });

  it("vicino al bordo destro scorre in avanti", async () => {
    const { el, ref } = contenitore();
    const { result } = renderHook(() => useEdgeAutoScroll(ref));

    act(() => result.current.update(980, 300));
    await frames(5);

    expect(el.scrollLeft).toBeGreaterThan(500);
  });

  it("vicino al bordo sinistro scorre indietro", async () => {
    const { el, ref } = contenitore();
    const { result } = renderHook(() => useEdgeAutoScroll(ref));

    act(() => result.current.update(20, 300));
    await frames(5);

    expect(el.scrollLeft).toBeLessThan(500);
  });

  it("più si è vicini al bordo più si va veloce", async () => {
    const appena = contenitore();
    const sulBordo = contenitore();
    const a = renderHook(() => useEdgeAutoScroll(appena.ref));
    const b = renderHook(() => useEdgeAutoScroll(sulBordo.ref));

    act(() => a.result.current.update(915, 300)); // appena dentro la fascia
    act(() => b.result.current.update(999, 300)); // sul bordo
    await frames(5);

    expect(sulBordo.el.scrollLeft - 500).toBeGreaterThan(appena.el.scrollLeft - 500);
  });

  it("tornando al centro si ferma", async () => {
    const { el, ref } = contenitore();
    const { result } = renderHook(() => useEdgeAutoScroll(ref));

    act(() => result.current.update(980, 300));
    await frames(3);
    const dopoIlBordo = el.scrollLeft;

    act(() => result.current.update(500, 300));
    await frames(5);

    expect(el.scrollLeft).toBe(dopoIlBordo);
  });

  it("stop ferma lo scorrimento (fine del trascinamento)", async () => {
    const { el, ref } = contenitore();
    const { result } = renderHook(() => useEdgeAutoScroll(ref));

    act(() => result.current.update(980, 300));
    await frames(3);
    act(() => result.current.stop());
    const alRilascio = el.scrollLeft;
    await frames(5);

    expect(el.scrollLeft).toBe(alRilascio);
  });

  it("lo smontaggio interrompe il loop", async () => {
    const { el, ref } = contenitore();
    const { result, unmount } = renderHook(() => useEdgeAutoScroll(ref));

    act(() => result.current.update(980, 300));
    await frames(2);
    unmount();
    const alloSmontaggio = el.scrollLeft;
    await frames(5);

    expect(el.scrollLeft).toBe(alloSmontaggio);
  });
});

describe("bersaglio sotto il puntatore", () => {
  it("mentre scorre riavvisa il chiamante con l'ultima posizione del puntatore", async () => {
    // Il puntatore è fermo sul bordo: senza questo richiamo nessun pointermove
    // arriverebbe e la colonna evidenziata resterebbe quella di partenza.
    const { ref } = contenitore();
    const onScroll = vi.fn();
    const { result } = renderHook(() => useEdgeAutoScroll(ref, onScroll));

    act(() => result.current.update(980, 250));
    await frames(3);

    expect(onScroll).toHaveBeenCalled();
    expect(onScroll).toHaveBeenLastCalledWith(980, 250);
  });

  it("a fondo corsa smette di riavvisare (niente lavoro a vuoto)", async () => {
    const { ref } = contenitore(2000); // già tutto a destra
    const onScroll = vi.fn();
    const { result } = renderHook(() => useEdgeAutoScroll(ref, onScroll));

    act(() => result.current.update(980, 300));
    await frames(5);

    expect(onScroll).not.toHaveBeenCalled();
  });

  it("senza contenitore non esplode", async () => {
    const ref = createRef<HTMLDivElement>();
    const { result } = renderHook(() => useEdgeAutoScroll(ref));
    act(() => result.current.update(980, 300));
    await frames(3);
    expect(true).toBe(true);
  });
});
