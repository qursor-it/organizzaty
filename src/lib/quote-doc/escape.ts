/**
 * Escaping HTML per l'interpolazione di testo semplice nel documento.
 *
 * Il renderer costruisce stringhe, non elementi React: nessuno escapa per noi.
 * Regola del pacchetto: OGNI valore di testo passa da `esc()`, i soli campi
 * inseriti tali e quali sono quelli rich-text, già sanitizzati al confine di
 * scrittura (`quote.sanitize.ts`) e ri-sanitizzati in modo difensivo
 * dall'anteprima prima di finire in `dangerouslySetInnerHTML`.
 */
const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Testo → HTML sicuro. `null`/`undefined` diventano stringa vuota. */
export function esc(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[&<>"']/g, (char) => ENTITIES[char]);
}

/**
 * Unica forma ammessa dello schema `data:`: un'IMMAGINE in base64.
 *
 * Serve alla stampa (Fase 5b): il documento mandato al sidecar è autoportante
 * e non fa nessuna richiesta di rete durante il rendering, quindi i loghi
 * viaggiano incorporati. Il perimetro resta stretto — solo `image/*` e solo
 * base64: un `data:text/html` o un `data:` dentro un `href` sarebbero un
 * vettore vero, mentre un'immagine (SVG compreso) in `<img src>` non esegue
 * script in nessun browser.
 */
const DATA_IMAGE_URL =
  /^data:image\/(?:png|jpeg|jpg|gif|webp|avif|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/;

/** Escaping di un URL da mettere in `src`/`href`: solo schemi innocui. */
export function escUrl(value: string | null | undefined): string {
  if (!value) return "";
  const trimmed = value.trim();
  // Nessun `esc()`: l'alfabeto base64 dell'espressione sopra non contiene
  // nessun carattere da escapare, e un logo incorporato è grande.
  if (DATA_IMAGE_URL.test(trimmed)) return trimmed;
  // `javascript:` e gli altri `data:` non hanno nessun uso legittimo in un
  // documento: il logo arriva da una URL di storage (o dal data-URI qui
  // sopra), i link dal rich-text (già filtrato dalla stessa allowlist di
  // schemi, vedi collab/sanitize-config.ts).
  if (/^(?:javascript|data|vbscript):/i.test(trimmed)) return "";
  return esc(trimmed);
}
