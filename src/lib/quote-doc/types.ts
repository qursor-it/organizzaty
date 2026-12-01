/**
 * Tipi del documento preventivo renderizzato.
 *
 * Framework-free per costruzione (stesso principio di
 * `src/lib/collab/sanitize-config.ts`): SOLO dati e tipi plain — niente React,
 * niente `next/*`, niente API del DOM, niente import da `src/modules/**` che
 * non siano tipi. Lo stesso modulo gira in tre posti:
 *
 * - nel server component che prepara l'anteprima,
 * - nel browser, dove l'editor ricostruisce la vista a ogni battuta,
 * - nel sidecar di stampa (Fase 5), che dal medesimo view-model produce il PDF.
 *
 * `react-dom/server` non è utilizzabile nel grafo dell'app (il layer RSC lancia
 * all'import): per questo il renderer costruisce stringhe, non elementi React.
 *
 * Il view-model è JSON-safe: nessun `Date`, nessun `Decimal`. Le date e gli
 * importi arrivano qui GIÀ formattati, perché la formattazione è una decisione
 * del dominio (it-IT, Europe/Rome, EUR) e deve dare lo stesso identico byte
 * nell'anteprima e nel PDF.
 */

/** Sorgente di un font per `@font-face` nel CSS del documento. */
export interface QuoteDocFontSource {
  /** Nome della famiglia dichiarato in `font-family` (es. "Geist"). */
  family: string;
  /** `normal` | `italic`. */
  style: string;
  /** Peso o intervallo di pesi (es. "400", "100 900"). */
  weight: string;
  /** URL del file woff2: `/fonts/...` nell'anteprima, assoluto/`file://` in stampa. */
  src: string;
}

/** Testata del documento: numero, titoli e date già formattate. */
export interface QuoteDocHeader {
  number: string;
  title: string | null;
  subtitle: string | null;
  subject: string | null;
  /** Già formattata in it-IT/Europe/Rome (es. "12 marzo 2026"). */
  issueDate: string | null;
  validUntil: string | null;
  /** Presente anche in V1 monovaluta (CLAUDE.md, regola 7). */
  currency: string;
}

/** Intestazione di una parte (cliente): nome più righe di indirizzo/fiscali. */
export interface QuoteDocParty {
  name: string;
  /** Righe già composte e filtrate: il renderer le stampa così come sono. */
  addressLines: string[];
  /**
   * Marchio del cliente in testata. `null` quando non ce n'è uno: il renderer
   * non mette segnaposto. In anteprima è la route autenticata dell'allegato;
   * in stampa (Fase 5) sarà la stessa immagine risolta per il sidecar.
   */
  logoUrl: string | null;
}

/** Brand emittente. */
export interface QuoteDocBrand {
  name: string;
  logoUrl: string | null;
  website: string | null;
}

/** Una fase di lavoro (proiezione di QuoteLine). */
export interface QuoteDocPhase {
  position: number;
  title: string;
  subtitle: string | null;
  /** Rich-text già sanitizzato a monte: il renderer lo inserisce tale e quale. */
  descriptionHtml: string | null;
  deliverable: string | null;
  /** Giornate stimate: presentazione, mai dentro i totali. */
  effortDays: number | null;
  /** Etichetta pronta ("5 giornate"), `null` se la fase non ha una stima. */
  effortDaysLabel: string | null;
  /** Importo grezzo (lineTotal), utile per i test e per gli ordinamenti. */
  amount: number;
  amountLabel: string;
}

/** Riga del riepilogo economico (una per fase). */
export interface QuoteDocSummaryRow {
  label: string;
  amountLabel: string;
}

/**
 * Riepilogo economico. Ogni etichetta opzionale è `null` quando la voce non va
 * mostrata: il renderer non decide, si limita a saltare ciò che è `null`.
 */
export interface QuoteDocSummary {
  rows: QuoteDocSummaryRow[];
  subtotalLabel: string;
  /** Già col segno negativo. `null` quando lo sconto di testata è 0. */
  discountLabel: string | null;
  taxRate: number;
  /** Aliquota pronta da stampare ("22%"). `null` in regime forfettario. */
  taxRateLabel: string | null;
  /** `null` in regime forfettario (aliquota 0). */
  taxLabel: string | null;
  /** `null` quando la marca da bollo non è applicata. */
  marcaDaBolloLabel: string | null;
  totalLabel: string;
  /** Somma delle giornate: `null` se nessuna fase ne dichiara. */
  totalDaysLabel: string | null;
}

export interface QuoteDocTimelineItem {
  label: string;
  period: string;
}

export interface QuoteDocClause {
  title: string;
  /** Rich-text già sanitizzato a monte. */
  bodyHtml: string;
}

/** Sezione opzionale del documento, già filtrata e ordinata dal view-model. */
export interface QuoteDocSection {
  key: string;
  label: string;
  contentHtml: string;
}

/** Tutto ciò che serve al renderer, e nulla di più. */
export interface QuoteDocumentViewModel {
  templateId: string;
  header: QuoteDocHeader;
  client: QuoteDocParty;
  brand: QuoteDocBrand;
  introHtml: string | null;
  phases: QuoteDocPhase[];
  summary: QuoteDocSummary;
  timeline: QuoteDocTimelineItem[];
  clauses: QuoteDocClause[];
  sections: QuoteDocSection[];
  /** Emittente per lo spazio firme; `null` = niente spazio firme (snapshot vecchi). */
  issuer: QuoteDocIssuer | null;
}

export interface QuoteDocIssuer {
  name: string;
  /** Firma caricata dal profilo, pronta per `<img src>`; `null` = riga da firmare a mano. */
  signatureUrl: string | null;
}

// --- Sorgente del view-model -------------------------------------------------
//
// Forma STRUTTURALE del preventivo, non il tipo del modulo: `QuoteWithLines` la
// soddisfa (vedi il controllo di assegnabilità in quote-doc.test.ts), ma
// l'editor può costruirla anche dal proprio stato locale, senza inventarsi
// `pdfs`, `id` o `deletedAt` che al documento non servono. È anche ciò che
// tiene questo pacchetto indipendente da Prisma e da Zod.

export interface QuoteDocSourceLine {
  position: number;
  title: string;
  subtitle: string | null;
  deliverable: string | null;
  descriptionHtml: string | null;
  effortDays: number | null;
  lineTotal: number;
}

export interface QuoteDocSourceClause {
  position: number;
  title: string;
  bodyHtml: string;
}

export interface QuoteDocSourceTimelineItem {
  label: string;
  period: string;
}

export interface QuoteDocSourceSection {
  key: string;
  /** Solo sezioni personalizzate: il titolo scelto dall'utente. */
  title?: string | null;
  enabled: boolean;
  position: number;
  contentHtml?: string | null;
}

export interface QuoteDocSourceQuote {
  number: string;
  title: string | null;
  subtitle: string | null;
  subject: string | null;
  introHtml: string | null;
  currency: string;
  /** `Date` dal DB, stringa ("YYYY-MM-DD" o ISO) dallo stato dell'editor. */
  issueDate: Date | string | null;
  validUntil: Date | string | null;
  subtotalAmount: number;
  discountAmount: number;
  taxRate: number;
  taxAmount: number;
  marcaDaBolloApplied: boolean;
  marcaDaBolloAmount: number;
  totalAmount: number;
  templateId: string;
  timelineItems: QuoteDocSourceTimelineItem[];
  sectionsConfig: QuoteDocSourceSection[];
  lines: QuoteDocSourceLine[];
  clauses: QuoteDocSourceClause[];
}

/** Anagrafica cliente: solo i campi che finiscono in intestazione. */
export interface QuoteDocSourceClient {
  name: string;
  /** Logo del cliente (raster). Assente nell'editor finché non si ricarica. */
  logoUrl?: string | null;
  vatNumber?: string | null;
  taxCode?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  postalCode?: string | null;
  province?: string | null;
  country?: string | null;
}

export interface QuoteDocSourceBrand {
  name: string;
  logoUrl?: string | null;
  website?: string | null;
}

export interface QuoteDocSourceIssuer {
  name: string;
  /** Firma: route dell'app nell'anteprima, data-URI in stampa. */
  signatureUrl?: string | null;
}

export interface QuoteDocumentInput {
  quote: QuoteDocSourceQuote;
  /** `null` quando il cliente non è (ancora) selezionato. */
  client: QuoteDocSourceClient | null;
  brand: QuoteDocSourceBrand;
  /** Emittente del preventivo; assente negli snapshot nati prima dello spazio firme. */
  issuer?: QuoteDocSourceIssuer | null;
}
