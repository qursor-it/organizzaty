/**
 * Costruzione del view-model del documento preventivo.
 *
 * Funzione PURA e deterministica: stesso input, stessa stringa in uscita, sia
 * nel browser (anteprima che si ridisegna a ogni battuta) sia nel sidecar di
 * stampa. Per questo qui dentro non c'è nessuna chiamata a service, nessun
 * `Date.now()` e nessuna lettura di ambiente: la validità del preventivo è un
 * dato, non "oggi".
 *
 * Formattazione fissata una volta sola: `it-IT`, fuso `Europe/Rome` per le date
 * (CLAUDE.md, regola 6) e `formatMoney` per gli importi — lo stesso
 * formattatore del resto della UI, così un totale non cambia aspetto passando
 * dalla scheda al PDF.
 */
import { formatMoney } from "@/lib/money";
// Import di SOLI TIPI da `src/modules/**`: `quote.types.ts` non ha import a
// runtime, quindi il pacchetto resta framework-free (vedi ./types.ts).
import type { QuoteDocumentSnapshot } from "@/modules/quotes/quote.types";
import type {
  QuoteDocClause,
  QuoteDocPhase,
  QuoteDocSection,
  QuoteDocSourceClient,
  QuoteDocSummary,
  QuoteDocSummaryRow,
  QuoteDocTimelineItem,
  QuoteDocumentInput,
  QuoteDocumentViewModel,
} from "./types";

/** Fuso di visualizzazione di default (CLAUDE.md, regola 6). */
const DOC_TIMEZONE = "Europe/Rome";
const DOC_LOCALE = "it-IT";

export interface QuoteDocLocaleOptions {
  locale?: string;
  timeZone?: string;
}

/** Etichette italiane delle sezioni standard (chiavi di `sectionKeySchema`). */
export const QUOTE_DOC_SECTION_LABELS: Record<string, string> = {
  perimetro_escluso: "Perimetro escluso",
  fase_successiva: "Fase successiva",
  garanzia: "Garanzia",
  proprieta_software: "Proprietà del software",
  costi_terze_parti: "Costi di terze parti",
  note_finali: "Note finali",
};

/**
 * Sezioni aggiunte dall'utente oltre alle standard: chiave `custom-…`, titolo
 * scritto a mano. Vivono nello stesso `sectionsConfig` delle standard.
 */
export const CUSTOM_SECTION_KEY = /^custom-[a-z0-9-]{1,64}$/;

/** Tetto delle sezioni di un documento: le sei standard più le personalizzate. */
export const MAX_QUOTE_SECTIONS = 30;

const DATE_OPTIONS: Intl.DateTimeFormatOptions = {
  day: "numeric",
  month: "long",
  year: "numeric",
};

// Costruire un formattatore Intl costa: l'anteprima ricostruisce il view-model
// a ogni pausa di digitazione, quindi si riusano (stesso approccio di
// src/lib/datetime.ts e src/lib/money.ts).
const dateFormatters = new Map<string, Intl.DateTimeFormat>();
const numberFormatters = new Map<string, Intl.NumberFormat>();

function dateFormatter(locale: string, timeZone: string): Intl.DateTimeFormat {
  const key = `${locale}|${timeZone}`;
  let formatter = dateFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { timeZone, ...DATE_OPTIONS });
    dateFormatters.set(key, formatter);
  }
  return formatter;
}

function numberFormatter(locale: string): Intl.NumberFormat {
  let formatter = numberFormatters.get(locale);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      useGrouping: "always",
      maximumFractionDigits: 2,
    });
    numberFormatters.set(locale, formatter);
  }
  return formatter;
}

/**
 * `Date` dal DB, stringa dallo stato dell'editor (`<input type="date">` manda
 * "YYYY-MM-DD"). Una data non valida diventa `null` invece di far esplodere il
 * render con "RangeError: Invalid time value" — stessa tolleranza di
 * `formatRome` in src/lib/datetime.ts.
 */
function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(
  value: Date | string | null | undefined,
  locale: string,
  timeZone: string,
): string | null {
  const date = toDate(value);
  return date ? dateFormatter(locale, timeZone).format(date) : null;
}

function money(amount: number, currency: string, locale: string): string {
  return formatMoney(amount, locale, { currency });
}

/** "1 giornata" / "5 giornate" / "0,5 giornate". */
function daysLabel(days: number, locale: string): string {
  const noun = days === 1 ? "giornata" : "giornate";
  return `${numberFormatter(locale).format(days)} ${noun}`;
}

function nonEmpty(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Righe di intestazione del cliente: indirizzo e identificativi fiscali, già
 * composti e senza buchi. Il codice fiscale si omette quando ripete la partita
 * IVA (caso comune delle ditte individuali).
 */
function clientAddressLines(client: QuoteDocSourceClient): string[] {
  const lines: string[] = [];
  const push = (value: string | null) => {
    if (value) lines.push(value);
  };

  push(nonEmpty(client.addressLine1));
  push(nonEmpty(client.addressLine2));

  const city = [nonEmpty(client.postalCode), nonEmpty(client.city)]
    .filter(Boolean)
    .join(" ");
  const province = nonEmpty(client.province);
  push(city ? (province ? `${city} (${province})` : city) : province);

  const country = nonEmpty(client.country);
  // "IT" è l'implicito di ogni documento emesso da qui: stamparlo sarebbe solo
  // rumore, mentre un paese estero è un'informazione che conta.
  if (country && country.toUpperCase() !== "IT") lines.push(country);

  const vat = nonEmpty(client.vatNumber);
  const taxCode = nonEmpty(client.taxCode);
  if (vat) lines.push(`P. IVA ${vat}`);
  if (taxCode && taxCode !== vat) lines.push(`C.F. ${taxCode}`);

  return lines;
}

function buildPhases(
  input: QuoteDocumentInput,
  locale: string,
): QuoteDocPhase[] {
  const { currency } = input.quote;
  return [...input.quote.lines]
    .sort((a, b) => a.position - b.position)
    .map((line) => ({
      position: line.position,
      title: line.title,
      subtitle: nonEmpty(line.subtitle),
      descriptionHtml: nonEmpty(line.descriptionHtml),
      deliverable: nonEmpty(line.deliverable),
      effortDays: line.effortDays ?? null,
      effortDaysLabel:
        line.effortDays != null ? daysLabel(line.effortDays, locale) : null,
      // L'importo della fase è il totale di riga: quantità e prezzo unitario
      // restano dettagli di calcolo, il documento parla di fasi e di cifre.
      amount: line.lineTotal,
      amountLabel: money(line.lineTotal, currency, locale),
    }));
}

function buildSummary(
  input: QuoteDocumentInput,
  phases: QuoteDocPhase[],
  locale: string,
): QuoteDocSummary {
  const q = input.quote;
  const rows: QuoteDocSummaryRow[] = phases.map((phase) => ({
    label: phase.title,
    amountLabel: phase.amountLabel,
  }));

  // Le giornate si sommano solo se qualcuno le ha dichiarate: un totale "0
  // giornate" su un preventivo che non stima l'impegno è un'informazione falsa.
  const withDays = phases.filter((p) => p.effortDays != null);
  const totalDays = withDays.reduce((acc, p) => acc + (p.effortDays ?? 0), 0);

  return {
    rows,
    subtotalLabel: money(q.subtotalAmount, q.currency, locale),
    // Già col segno: lo sconto è una sottrazione, e decidere qui come si legge
    // evita che il renderer si inventi un "-" concatenato a mano.
    discountLabel:
      q.discountAmount > 0 ? money(-q.discountAmount, q.currency, locale) : null,
    taxRate: q.taxRate,
    taxRateLabel:
      q.taxRate > 0 ? `${numberFormatter(locale).format(q.taxRate)}%` : null,
    taxLabel: q.taxRate > 0 ? money(q.taxAmount, q.currency, locale) : null,
    marcaDaBolloLabel: q.marcaDaBolloApplied
      ? money(q.marcaDaBolloAmount, q.currency, locale)
      : null,
    totalLabel: money(q.totalAmount, q.currency, locale),
    totalDaysLabel: withDays.length > 0 ? daysLabel(totalDays, locale) : null,
  };
}

function buildSections(input: QuoteDocumentInput): QuoteDocSection[] {
  return [...input.quote.sectionsConfig]
    .filter((section) => section.enabled && nonEmpty(section.contentHtml))
    .sort((a, b) => a.position - b.position)
    .flatMap((section) => {
      // Titolo scritto dall'utente, poi etichetta standard. Una chiave
      // sconosciuta (template futuro, dato migrato) ripiega sulla chiave stessa
      // invece di perdere il contenuto; una sezione personalizzata ancora senza
      // titolo resta fuori, come una fase senza titolo.
      const label =
        section.title?.trim() ||
        QUOTE_DOC_SECTION_LABELS[section.key] ||
        (CUSTOM_SECTION_KEY.test(section.key) ? "" : section.key);
      if (!label) return [];
      return [{ key: section.key, label, contentHtml: section.contentHtml!.trim() }];
    });
}

function buildClauses(input: QuoteDocumentInput): QuoteDocClause[] {
  return [...input.quote.clauses]
    .sort((a, b) => a.position - b.position)
    .map((clause) => ({ title: clause.title, bodyHtml: clause.bodyHtml }));
}

function buildTimeline(input: QuoteDocumentInput): QuoteDocTimelineItem[] {
  return input.quote.timelineItems.map((item) => ({
    label: item.label,
    period: item.period,
  }));
}

/** Costruisce il view-model completo. Pura: nessun IO, nessun orologio. */
export function buildQuoteDocumentViewModel(
  input: QuoteDocumentInput,
  options: QuoteDocLocaleOptions = {},
): QuoteDocumentViewModel {
  const locale = options.locale ?? DOC_LOCALE;
  const timeZone = options.timeZone ?? DOC_TIMEZONE;
  const q = input.quote;
  const phases = buildPhases(input, locale);

  return {
    templateId: q.templateId,
    header: {
      number: q.number,
      title: nonEmpty(q.title),
      subtitle: nonEmpty(q.subtitle),
      subject: nonEmpty(q.subject),
      issueDate: formatDate(q.issueDate, locale, timeZone),
      validUntil: formatDate(q.validUntil, locale, timeZone),
      currency: q.currency,
    },
    client: {
      name: input.client?.name ?? "",
      addressLines: input.client ? clientAddressLines(input.client) : [],
      logoUrl: nonEmpty(input.client?.logoUrl),
    },
    brand: {
      name: input.brand.name,
      logoUrl: nonEmpty(input.brand.logoUrl),
      website: nonEmpty(input.brand.website),
    },
    introHtml: nonEmpty(q.introHtml),
    phases,
    summary: buildSummary(input, phases, locale),
    timeline: buildTimeline(input),
    clauses: buildClauses(input),
    sections: buildSections(input),
    issuer: input.issuer
      ? { name: input.issuer.name, signatureUrl: nonEmpty(input.issuer.signatureUrl) }
      : null,
  };
}

/**
 * Immagini già risolte in sorgenti pronte per `<img src>`: in stampa sono
 * data-URI costruiti dai byte copiati nella versione, perché il documento
 * mandato al sidecar non deve fare nessuna richiesta di rete.
 */
export interface QuoteDocResolvedAssets {
  clientLogoSrc?: string | null;
  brandLogoSrc?: string | null;
  issuerSignatureSrc?: string | null;
}

/**
 * View-model costruito dallo SNAPSHOT di una versione, non dal preventivo vivo.
 *
 * È il punto in cui il versioning mantiene la sua promessa: la versione N si
 * ridisegna dai suoi dati congelati, senza toccare il database — se domani
 * l'anagrafica del cliente cambia o una fase viene riscritta, il PDF della
 * versione N resta quello di allora.
 *
 * Non reimplementa niente: rimette lo snapshot nella forma sorgente e passa da
 * `buildQuoteDocumentViewModel`, così anteprima e stampa restano la stessa
 * funzione (e la stessa formattazione) per costruzione. Pura come lei: gli
 * asset arrivano GIÀ risolti dal chiamante, che è l'unico a poter leggere
 * storage e disco.
 */
export function buildViewModelFromSnapshot(
  snapshot: QuoteDocumentSnapshot,
  assets: QuoteDocResolvedAssets = {},
  options: QuoteDocLocaleOptions = {},
): QuoteDocumentViewModel {
  const s = snapshot;
  return buildQuoteDocumentViewModel(
    {
      quote: {
        number: s.number,
        title: s.title,
        subtitle: s.subtitle,
        subject: s.subject,
        introHtml: s.introHtml,
        currency: s.currency,
        issueDate: s.issueDate,
        validUntil: s.validUntil,
        subtotalAmount: s.totals.subtotalAmount,
        discountAmount: s.totals.discountAmount,
        taxRate: s.totals.taxRate,
        taxAmount: s.totals.taxAmount,
        marcaDaBolloApplied: s.totals.marcaDaBolloApplied,
        marcaDaBolloAmount: s.totals.marcaDaBolloAmount,
        totalAmount: s.totals.totalAmount,
        templateId: s.templateId,
        timelineItems: s.timelineItems,
        sectionsConfig: s.sections,
        lines: s.lines,
        clauses: s.clauses,
      },
      client: {
        ...s.client,
        // Il logo NON è quello dell'anagrafica di oggi: è la copia appartenente
        // a questa versione, risolta dal chiamante.
        logoUrl: assets.clientLogoSrc ?? null,
      },
      brand: {
        name: s.brand.name,
        logoUrl: assets.brandLogoSrc ?? null,
        website: s.brand.website,
      },
      // Snapshot nato prima dello spazio firme: resta senza, e si ristampa
      // identico a com'era.
      issuer: s.issuer
        ? { name: s.issuer.name, signatureUrl: assets.issuerSignatureSrc ?? null }
        : null,
    },
    options,
  );
}
