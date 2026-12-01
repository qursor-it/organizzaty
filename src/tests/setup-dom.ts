/**
 * Setup comune dei test che girano in jsdom (i test componente).
 *
 * jsdom non implementa `window.matchMedia`, che `useIsMobile()` interroga per
 * scegliere fra dialog centrato e bottom sheet: senza questo stub qualunque
 * componente responsive esplode al mount con "matchMedia is not a function".
 * Il default risponde "nessuna media query soddisfatta", cioè viewport
 * desktop — coerente con l'innerWidth di 1024 che jsdom riporta.
 *
 * Un test che deve simulare il mobile può sovrascrivere `window.matchMedia`
 * (e `window.innerWidth`) per conto suo.
 */
if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  window.matchMedia = (query: string): MediaQueryList =>
    ({
      media: query,
      matches: false,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}
