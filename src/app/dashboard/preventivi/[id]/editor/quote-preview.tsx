"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { sanitizeOptionalRichHtml } from "@/components/editor/sanitize-rich-html";
import { buildDocumentCss } from "@/lib/quote-doc/document-css";
import { quoteDocFontSources, type QuoteDocFontKey } from "@/lib/quote-doc/fonts";
import { renderQuoteDocumentHtml } from "@/lib/quote-doc/render";
import type { QuoteDocumentInput } from "@/lib/quote-doc/types";
import { buildQuoteDocumentViewModel } from "@/lib/quote-doc/view-model";
import { cn } from "@/lib/utils";

/** Larghezza di una pagina A4 in pixel CSS (210mm a 96dpi). */
const A4_WIDTH_PX = (210 * 96) / 25.4;

/** Pausa prima di ricostruire il documento: l'anteprima non insegue i tasti. */
const RERENDER_DELAY_MS = 300;

/**
 * Ri-sanitizzazione difensiva dei soli frammenti rich-text, PRIMA di costruire
 * il view-model.
 *
 * Si sanitizzano i pezzi in ingresso e non il documento renderizzato: passare
 * l'intero documento da DOMPurify significherebbe fargli riscrivere anche il
 * markup del renderer (tabelle, `<section>`, attributi `class`), che nella
 * allowlist condivisa non c'è — l'anteprima uscirebbe diversa dal PDF, che è
 * esattamente ciò che questo pacchetto esiste per evitare.
 */
function sanitizeInput(input: QuoteDocumentInput): QuoteDocumentInput {
  const { quote } = input;
  return {
    ...input,
    quote: {
      ...quote,
      introHtml: sanitizeOptionalRichHtml(quote.introHtml),
      lines: quote.lines.map((l) => ({
        ...l,
        descriptionHtml: sanitizeOptionalRichHtml(l.descriptionHtml),
      })),
      clauses: quote.clauses.map((c) => ({
        ...c,
        bodyHtml: sanitizeOptionalRichHtml(c.bodyHtml) ?? "",
      })),
      sectionsConfig: quote.sectionsConfig.map((s) => ({
        ...s,
        contentHtml: sanitizeOptionalRichHtml(s.contentHtml),
      })),
    },
  };
}

function renderDocument(input: QuoteDocumentInput): string {
  return renderQuoteDocumentHtml(buildQuoteDocumentViewModel(sanitizeInput(input)));
}

/**
 * Anteprima A4 del documento.
 *
 * Ricostruisce il view-model NEL BROWSER a partire dallo stato vivo
 * dell'editor: `buildQuoteDocumentViewModel` e `renderQuoteDocumentHtml` sono
 * TypeScript puro, quindi la stringa prodotta qui è la stessa che il sidecar
 * di stampa produrrà in Fase 5 — l'anteprima non è "una resa approssimata", è
 * il documento.
 *
 * Il markup è `aria-hidden`: è un'immagine del risultato, non una seconda
 * copia navigabile dei contenuti che l'utente sta già scrivendo nel form
 * accanto. Chi usa uno screen reader legge la nota testuale e resta sul form.
 */
export function QuotePreview({
  input,
  fontKey,
  className,
}: {
  input: QuoteDocumentInput;
  /** Font scelto in Impostazioni: non dipende dai dati, il CSS si ricostruisce solo se cambia. */
  fontKey: QuoteDocFontKey;
  className?: string;
}) {
  const documentCss = useMemo(
    () => buildDocumentCss(quoteDocFontSources(fontKey), fontKey),
    [fontKey],
  );
  // Primo render immediato (niente pagina bianca in attesa del debounce).
  const [html, setHtml] = useState(() => renderDocument(input));
  const containerRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [pageHeight, setPageHeight] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => setHtml(renderDocument(input)), RERENDER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [input]);

  // La pagina ha una larghezza fissa (210mm): per stare nella colonna si
  // riduce in scala, non si riflowa — altrimenti l'anteprima mentirebbe
  // sull'impaginazione reale.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const measure = () => {
      const available = container.clientWidth;
      if (available > 0) setScale(Math.min(1, available / A4_WIDTH_PX));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // `transform` non occupa spazio nel flusso: l'altezza del contenitore va
  // riportata a mano, o sotto l'anteprima resterebbe il vuoto della pagina a
  // grandezza naturale.
  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const measure = () => setPageHeight(page.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    return () => observer.disconnect();
  }, [html]);

  const pageStyle = useMemo(
    () => ({ transform: `scale(${scale})`, transformOrigin: "top left" as const }),
    [scale],
  );

  return (
    <div className={cn("min-w-0", className)}>
      <style>{documentCss}</style>
      <p className="sr-only">
        Anteprima del documento preventivo, in sola lettura: rispecchia i campi
        del modulo di modifica.
      </p>
      <div ref={containerRef} className="w-full overflow-hidden">
        <div style={{ height: pageHeight * scale }}>
          <div
            ref={pageRef}
            aria-hidden="true"
            // Il documento è fuori dall'albero di accessibilità e non ha
            // un'etichetta: è l'unico aggancio stabile per gli E2E, che
            // verificano che l'anteprima rispecchi il modulo.
            data-testid="anteprima-documento"
            className="qdoc-page"
            style={pageStyle}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
      </div>
    </div>
  );
}
