/**
 * Registro dei template di documento.
 *
 * Volutamente minimo: un template decide SOLO l'ordine dei blocchi, non come
 * ciascuno viene disegnato. Niente plugin per sezione — quando servirà un
 * "qursor-standard-v2" che sposta il riepilogo economico in fondo, basterà
 * aggiungere una voce qui senza toccare `render.ts`.
 */

/** Blocchi ordinabili del documento (testata, titolo e piè di pagina sono fissi). */
export type QuoteDocBlockKey =
  | "intro"
  | "phases"
  | "economics"
  | "timeline"
  | "sections"
  | "clauses";

export interface QuoteDocTemplate {
  id: string;
  label: string;
  sectionOrder: QuoteDocBlockKey[];
}

/**
 * Deve combaciare con `QUOTE_TEMPLATE_STANDARD_V1` di
 * `src/modules/quotes/quote.types.ts` (il valore salvato su `Quote.templateId`).
 * È ripetuto e non importato perché questo pacchetto non dipende da
 * `src/modules/**`: la coerenza dei due valori è fissata da un test.
 */
export const QUOTE_DOC_TEMPLATE_STANDARD_V1 = "qursor-standard-v1";

export const QUOTE_DOC_TEMPLATES: Record<string, QuoteDocTemplate> = {
  [QUOTE_DOC_TEMPLATE_STANDARD_V1]: {
    id: QUOTE_DOC_TEMPLATE_STANDARD_V1,
    label: "Standard Qursor",
    sectionOrder: [
      "intro",
      "phases",
      "economics",
      "timeline",
      "sections",
      "clauses",
    ],
  },
};

/**
 * Template di un id, con ripiego sullo standard: un preventivo con un
 * `templateId` sconosciuto (template rimosso, riga migrata) si deve comunque
 * poter aprire e stampare.
 */
export function resolveQuoteDocTemplate(templateId: string): QuoteDocTemplate {
  return (
    QUOTE_DOC_TEMPLATES[templateId] ??
    QUOTE_DOC_TEMPLATES[QUOTE_DOC_TEMPLATE_STANDARD_V1]
  );
}
