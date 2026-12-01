"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Barra delle sezioni di una scheda (cliente, progetto), solo sotto `lg`.
 *
 * Su desktop le card stanno su due colonne e si vedono quasi tutte insieme; in
 * colonna singola diventano una pila lunghissima senza nessun modo di saltare
 * da una all'altra. Le ancore esistono già — le usano KPI e azioni rapide —
 * qui diventano una riga di chip scorrevole appiccicata in alto.
 *
 * Il contenitore di scroll del dashboard è la finestra (il wrapper della
 * sidebar è `min-h-svh`, nessun elemento intermedio scrolla) e la topbar non è
 * fissa: `top-0` è quindi il posto giusto, la barra si incolla al bordo alto
 * appena la topbar è uscita di scena.
 */
export interface SectionNavItem {
  /** Id dell'ancora (la `SectionCard` con lo stesso `id`). */
  id: string;
  label: string;
}

/**
 * Distanza dal bordo alto della finestra della linea che decide quale sezione è
 * "corrente": poco sotto la barra (~44px) e sotto lo `scroll-mt-16` con cui le
 * card atterrano dall'ancora, così la sezione appena raggiunta risulta subito
 * quella attiva.
 */
const ACTIVE_OFFSET_PX = 96;

/**
 * Tolleranza con cui lo scroll di pagina si considera "arrivato in fondo": i
 * browser mobile chiudono lo scroll con frazioni di pixel, `>=` esatto non
 * scatterebbe mai.
 */
const BOTTOM_EPSILON_PX = 4;

/**
 * Quanto tempo il ricentraggio resta zitto dopo che l'utente ha mosso la barra
 * (swipe o tap). Copre l'inerzia dello swipe: finché il dito lavora, la barra
 * sta dove l'utente l'ha lasciata.
 */
const USER_SCROLL_COOLDOWN_MS = 1200;

/**
 * Finestra entro cui gli scroll della barra partiti da qui non vanno letti come
 * gesti dell'utente: uno `scrollTo` fluido emette eventi di scroll per qualche
 * frame ed è indistinguibile da uno swipe se non lo si marca.
 */
const PROGRAMMATIC_SCROLL_MS = 700;

/**
 * Quanto la chip appena toccata resta attiva a prescindere dallo scroll-spy:
 * il tempo del salto all'ancora e degli eventi di scroll che si porta dietro.
 */
const TAP_PIN_MS = 600;

/** Aria lasciata ai lati della chip quando la barra la riporta in vista. */
const CHIP_MARGIN_PX = 12;

/**
 * Sezione corrente date le posizioni delle ancore (in ordine di pagina,
 * `top` relativo alla finestra) e se lo scroll è arrivato a fondo pagina.
 *
 * Regola normale: l'ultima ancora che ha superato la linea di lettura. Il fondo
 * pagina è un caso a parte, non un dettaglio: le ultime sezioni (allegati,
 * eventi, tag) stanno nell'ultima schermata e le loro ancore non raggiungono
 * mai la linea perché la pagina finisce prima — con la sola regola normale le
 * loro chip non si sarebbero accese in nessun modo. Quando non c'è più niente
 * da scorrere la sezione corrente è quindi l'ultima presente in pagina.
 */
export function pickActiveSection(
  anchors: { id: string; top: number }[],
  atBottom: boolean,
): string | null {
  if (anchors.length === 0) return null;
  if (atBottom) return anchors[anchors.length - 1].id;
  let current: string | null = null;
  for (const anchor of anchors) {
    if (anchor.top <= ACTIVE_OFFSET_PX) current = anchor.id;
  }
  return current;
}

/** Misura in pagina le ancore che esistono e gira la decisione alla regola. */
function activeSectionFor(ids: string[]): string | null {
  const anchors: { id: string; top: number }[] = [];
  for (const id of ids) {
    const el = document.getElementById(id);
    if (el) anchors.push({ id, top: el.getBoundingClientRect().top });
  }
  const root = document.documentElement;
  const scrollable = root.scrollHeight - window.innerHeight;
  // Una pagina che non scorre non è "a fondo pagina": accenderebbe l'ultima
  // chip già al caricamento, con l'utente ancora in cima.
  const atBottom =
    scrollable > BOTTOM_EPSILON_PX && scrollable - window.scrollY <= BOTTOM_EPSILON_PX;
  return pickActiveSection(anchors, atBottom);
}

/**
 * `sections` nell'ordine in cui stanno in pagina su mobile, e solo quelle che
 * la pagina renderizza davvero: un chip che porta a un'ancora inesistente non
 * farebbe niente.
 */
export function SectionNav({ sections }: { sections: SectionNavItem[] }) {
  const [active, setActive] = useState<string | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  /** Dito (o mouse) premuto sulla barra: il ricentraggio non la tocca. */
  const draggingRef = useRef(false);
  /** Ultimo momento in cui l'utente ha mosso la barra di sua iniziativa. */
  const userScrollAtRef = useRef(0);
  /** Fine della finestra in cui gli scroll della barra sono nostri, non suoi. */
  const programmaticUntilRef = useRef(0);
  /** Fine della finestra in cui vince la chip toccata, non lo scroll-spy. */
  const tapPinUntilRef = useRef(0);
  // Dipendenza stabile dell'effetto: l'array di sezioni si ricrea a ogni render.
  const ids = sections.map((s) => s.id).join(",");

  // Scroll-spy: misura le ancore a ogni frame di scroll e applica la regola di
  // `pickActiveSection`. Non è un IntersectionObserver perché metà delle card
  // arrivano in streaming dentro <Suspense> — il nodo osservato al mount viene
  // sostituito quando il contenuto vero prende il posto dello scheletro, e
  // l'osservatore resterebbe attaccato a un elemento staccato dal documento.
  // Qui gli elementi si ricercano per id a ogni frame, quindi lo scambio non si
  // nota.
  useEffect(() => {
    const list = ids.split(",");
    let frame = 0;
    function update() {
      frame = 0;
      // Da `lg` in su la barra è nascosta (`offsetParent` nullo): niente da
      // evidenziare e nessuna misura da prendere a ogni frame di scroll.
      if (!scrollerRef.current?.offsetParent) return;
      // La chip appena toccata resta accesa mentre la pagina salta all'ancora.
      if (Date.now() < tapPinUntilRef.current) return;
      setActive(activeSectionFor(list));
    }
    function onScroll() {
      if (frame === 0) frame = requestAnimationFrame(update);
    }
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [ids]);

  // Chi sta muovendo la barra: l'utente o noi. Senza questa distinzione il
  // ricentraggio rispondeva al proprio stesso scroll e, soprattutto, riportava
  // indietro la barra che l'utente aveva appena swipato per arrivare alle
  // ultime chip — che diventavano irraggiungibili.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const markUser = () => {
      userScrollAtRef.current = Date.now();
    };
    function onGestureStart() {
      draggingRef.current = true;
      // Il gesto ha la precedenza su un nostro scroll fluido ancora in corso.
      programmaticUntilRef.current = 0;
      markUser();
    }
    function onGestureEnd() {
      draggingRef.current = false;
      markUser();
    }
    function onBarScroll() {
      if (Date.now() < programmaticUntilRef.current) return;
      markUser();
    }
    scroller.addEventListener("pointerdown", onGestureStart);
    scroller.addEventListener("touchstart", onGestureStart, { passive: true });
    scroller.addEventListener("scroll", onBarScroll, { passive: true });
    // La fine del gesto si ascolta sulla finestra: il dito può alzarsi fuori
    // dalla barra.
    window.addEventListener("pointerup", onGestureEnd);
    window.addEventListener("pointercancel", onGestureEnd);
    window.addEventListener("touchend", onGestureEnd);
    window.addEventListener("touchcancel", onGestureEnd);
    return () => {
      scroller.removeEventListener("pointerdown", onGestureStart);
      scroller.removeEventListener("touchstart", onGestureStart);
      scroller.removeEventListener("scroll", onBarScroll);
      window.removeEventListener("pointerup", onGestureEnd);
      window.removeEventListener("pointercancel", onGestureEnd);
      window.removeEventListener("touchend", onGestureEnd);
      window.removeEventListener("touchcancel", onGestureEnd);
    };
  }, []);

  // Il chip attivo deve restare visibile nella riga scorrevole: si muove solo
  // la barra (non la pagina), solo quando il chip attivo cambia, solo se è
  // davvero fuori e solo dello spazio che serve. Mai mentre l'utente ha il dito
  // sulla barra o l'ha appena mossa: lì la posizione è una sua scelta.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !active) return;
    if (draggingRef.current) return;
    if (Date.now() - userScrollAtRef.current < USER_SCROLL_COOLDOWN_MS) return;
    const chip = scroller.querySelector<HTMLElement>(`[data-section="${active}"]`);
    if (!chip) return;
    // Posizione della chip nel contenuto scorrevole. Non `offsetLeft`: si
    // misura dall'`offsetParent`, che è la nav (è `sticky`, quindi posizionata)
    // e ci infilava dentro il suo padding orizzontale.
    const left =
      chip.getBoundingClientRect().left -
      scroller.getBoundingClientRect().left +
      scroller.scrollLeft;
    const right = left + chip.offsetWidth;
    let target = scroller.scrollLeft;
    if (left < scroller.scrollLeft + CHIP_MARGIN_PX) {
      target = left - CHIP_MARGIN_PX;
    } else if (right > scroller.scrollLeft + scroller.clientWidth - CHIP_MARGIN_PX) {
      target = right - scroller.clientWidth + CHIP_MARGIN_PX;
    }
    target = Math.max(0, Math.min(scroller.scrollWidth - scroller.clientWidth, target));
    if (Math.abs(target - scroller.scrollLeft) < 1) return;
    programmaticUntilRef.current = Date.now() + PROGRAMMATIC_SCROLL_MS;
    scroller.scrollTo({ left: target, behavior: "smooth" });
  }, [active]);

  // Il tap è una scelta esplicita e accende subito la sua chip: le ultime
  // sezioni stanno nell'ultima schermata, la pagina si ferma al proprio fondo
  // con la loro ancora ancora sotto la linea di lettura e lo scroll-spy da solo
  // non saprebbe dire quale delle tre l'utente ha chiesto.
  function activateChip(id: string) {
    tapPinUntilRef.current = Date.now() + TAP_PIN_MS;
    setActive(id);
  }

  return (
    <nav
      aria-label="Sezioni della scheda"
      // I margini negativi annullano il padding di `<main>`: la barra incollata
      // copre tutta la larghezza e il contenuto non le sfila di fianco.
      className="sticky top-0 z-20 -mx-4 border-b bg-background/95 px-4 backdrop-blur-sm md:-mx-6 md:px-6 lg:hidden"
    >
      <div ref={scrollerRef} className="flex gap-1.5 overflow-x-auto py-2">
        {sections.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            data-section={s.id}
            aria-current={active === s.id ? "true" : undefined}
            onClick={() => activateChip(s.id)}
            className={cn(
              "shrink-0 rounded-full border px-2.5 py-1 text-xs transition-colors",
              active === s.id
                ? "bg-muted font-medium text-foreground"
                : "text-muted-foreground hover:border-foreground/30 hover:text-foreground",
            )}
          >
            {s.label}
          </a>
        ))}
      </div>
    </nav>
  );
}
