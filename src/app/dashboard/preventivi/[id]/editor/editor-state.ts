/**
 * Stato dell'editor del documento preventivo e sue trasformazioni PURE.
 *
 * Framework-free per scelta (stesso principio di `src/lib/quote-doc/*`): niente
 * React, niente DOM, niente server action. Qui vivono le uniche regole che
 * possono rompersi in silenzio — costruzione del payload, riordino,
 * riconciliazione degli id assegnati dal DB e totali dell'anteprima — così sono
 * testabili senza montare l'editor.
 *
 * I componenti di `editor/` fanno solo da tastiera su questi dati.
 */
import { computeDocumentTotals } from "@/lib/fiscal/calc";
import type { DocumentTotals } from "@/lib/fiscal/types";
import { roundMoney, sumMoney } from "@/lib/money";
import type { QuoteDocSourceLine } from "@/lib/quote-doc/types";
import {
  CUSTOM_SECTION_KEY,
  QUOTE_DOC_SECTION_LABELS,
} from "@/lib/quote-doc/view-model";
import type { QuoteSectionKey, QuoteWithLines } from "@/modules/quotes/quote.types";

/**
 * Chiave locale di una riga: identifica fase/clausola/tempistica DENTRO la
 * sessione di editing, anche prima che esistano sul database.
 *
 * Non è mai inviata al server: serve come `key` di React e come aggancio della
 * riconciliazione degli id (vedi `reconcileSavedIds`). Un contatore di modulo
 * basta e resta deterministico nei test, dove `crypto.randomUUID` non aggiunge
 * nulla.
 */
let keySequence = 0;
export function nextLocalKey(prefix = "row"): string {
  keySequence += 1;
  return `${prefix}-${keySequence}`;
}

/**
 * Fase di lavoro in lavorazione. I campi numerici restano STRINGHE: un input
 * numerico passa per stati intermedi ("", "1.", "0,5") che un `number` non sa
 * rappresentare, e trasformarli a ogni battuta farebbe saltare il cursore.
 */
export interface PhaseState {
  key: string;
  /** Id sul database: assente finché la fase non è stata salvata almeno una volta. */
  id?: string;
  title: string;
  subtitle: string;
  deliverable: string;
  /** Giornate stimate (presentazione, mai nei totali). */
  effortDays: string;
  descriptionHtml: string;
  /** Importo della fase: la quantità è sempre 1, quindi è anche il totale riga. */
  unitPrice: string;
  /**
   * Sconto e aliquota di riga non sono modificabili qui (il documento ragiona
   * per importo di fase), ma si conservano: una riga creata dal form classico
   * può averli valorizzati e un salvataggio dell'editor non deve azzerarli.
   */
  discountAmount: number;
  taxRate: number;
  /**
   * Descrizione in testo semplice delle righe SENZA rich-text (form classico).
   * Si rimanda così com'è finché la fase non riceve una descrizione ricca, da
   * cui il service deriva da sé il testo semplice.
   */
  description: string;
}

export interface TimelineRowState {
  key: string;
  label: string;
  period: string;
}

export interface SectionState {
  /** Chiave standard (`sectionKeySchema`) o personalizzata (`custom-…`). */
  key: string;
  /** Titolo scritto dall'utente: esiste solo sulle sezioni personalizzate. */
  title: string;
  enabled: boolean;
  contentHtml: string;
}

export interface ClauseState {
  key: string;
  id?: string;
  /** Clausola di libreria da cui è stata copiata: la copia poi vive di vita propria. */
  sourceTemplateId?: string;
  title: string;
  bodyHtml: string;
}

/**
 * Stato dell'editor: UNICA fonte di verità del documento in lavorazione. Da qui
 * partono sia il salvataggio sia l'anteprima, così i due non possono divergere.
 *
 * La posizione di fasi, tempistiche, sezioni e clausole è l'INDICE nell'array:
 * non esiste un campo `position` da tenere allineato a mano, e il riordino è
 * uno spostamento di elementi (vedi `moveItem`).
 */
export interface QuoteEditorState {
  title: string;
  subtitle: string;
  subject: string;
  clientId: string;
  issueDate: string;
  validUntil: string;
  introHtml: string;
  lines: PhaseState[];
  timelineItems: TimelineRowState[];
  sectionsConfig: SectionState[];
  clauses: ClauseState[];
}

/**
 * Ordine delle sezioni opzionali di un documento nuovo. Le chiavi sono quelle
 * di `sectionKeySchema`, prese dalla mappa delle etichette del renderer per non
 * avere due elenchi da tenere allineati; l'annotazione di tipo fa verificare a
 * TypeScript che siano davvero chiavi valide, e uno unit test controlla che la
 * mappa non ne abbia altre.
 */
export const SECTION_KEYS: QuoteSectionKey[] = [
  "perimetro_escluso",
  "fase_successiva",
  "garanzia",
  "proprieta_software",
  "costi_terze_parti",
  "note_finali",
];

const STANDARD_SECTION_KEYS = new Set<string>(SECTION_KEYS);

export function isCustomSection(section: SectionState): boolean {
  return !STANDARD_SECTION_KEYS.has(section.key);
}

export function sectionLabel(section: SectionState): string {
  return (
    section.title.trim() ||
    QUOTE_DOC_SECTION_LABELS[section.key] ||
    "Sezione senza titolo"
  );
}

/**
 * Sezione personalizzata nuova, già attiva. La chiave finisce sul database, quindi
 * non basta `nextLocalKey` (il contatore riparte a ogni caricamento e
 * collide con le chiavi salvate); niente `crypto.randomUUID` perché su http
 * da IP di LAN il browser non lo espone.
 */
export function newCustomSection(): SectionState {
  const suffix = Math.random().toString(36).slice(2, 8);
  return {
    key: `custom-${Date.now().toString(36)}-${suffix}`,
    title: "",
    enabled: true,
    contentHtml: "",
  };
}

// --- Stato iniziale ---------------------------------------------------------

/** Date → valore di un `<input type="date">`, tollerante ai dati corrotti. */
function dateInput(value: Date | null): string {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

function numberInput(value: number | null | undefined): string {
  return value == null ? "" : String(value);
}

export function emptyPhase(): PhaseState {
  return {
    key: nextLocalKey("fase"),
    title: "",
    subtitle: "",
    deliverable: "",
    effortDays: "",
    descriptionHtml: "",
    unitPrice: "",
    discountAmount: 0,
    taxRate: 0,
    description: "",
  };
}

export function emptyTimelineRow(): TimelineRowState {
  return { key: nextLocalKey("tempistica"), label: "", period: "" };
}

export function emptyClause(): ClauseState {
  return { key: nextLocalKey("clausola"), title: "", bodyHtml: "" };
}

/**
 * Voce della libreria clausole come la usa il selettore: solo ciò che viene
 * copiato nel documento. `QuoteClauseTemplateData` la soddisfa.
 */
export interface ClauseTemplateOption {
  id: string;
  title: string;
  bodyHtml: string;
}

/**
 * Clausola inserita dalla libreria: titolo e testo si COPIANO nel documento
 * (snapshot all'inserimento). Da quel momento modificarla qui non tocca la
 * libreria, e modificare la libreria non riscrive i preventivi già fatti.
 */
export function clauseFromTemplate(template: ClauseTemplateOption): ClauseState {
  return {
    key: nextLocalKey("clausola"),
    sourceTemplateId: template.id,
    title: template.title,
    bodyHtml: template.bodyHtml,
  };
}

export function initialEditorState(quote: QuoteWithLines): QuoteEditorState {
  // Le sezioni salvate mantengono il loro ordine; le standard mai configurate
  // si accodano spente, così l'elenco mostra sempre tutte e sei le voci. Una
  // chiave sconosciuta (dato migrato) si scarta: non supererebbe lo schema e
  // bloccherebbe ogni salvataggio successivo. Le personalizzate restano.
  const configured = [...quote.sectionsConfig]
    .filter((s) => STANDARD_SECTION_KEYS.has(s.key) || CUSTOM_SECTION_KEY.test(s.key))
    .sort((a, b) => a.position - b.position)
    .map<SectionState>((s) => ({
      key: s.key,
      title: s.title ?? "",
      enabled: s.enabled,
      contentHtml: s.contentHtml ?? "",
    }));
  const present = new Set(configured.map((s) => s.key));
  const missing = SECTION_KEYS.filter((key) => !present.has(key)).map<SectionState>(
    (key) => ({ key, title: "", enabled: false, contentHtml: "" }),
  );

  return {
    title: quote.title ?? "",
    subtitle: quote.subtitle ?? "",
    subject: quote.subject ?? "",
    clientId: quote.clientId,
    issueDate: dateInput(quote.issueDate),
    validUntil: dateInput(quote.validUntil),
    introHtml: quote.introHtml ?? "",
    lines: [...quote.lines]
      .sort((a, b) => a.position - b.position)
      .map<PhaseState>((line) => ({
        key: nextLocalKey("fase"),
        id: line.id,
        title: line.title,
        subtitle: line.subtitle ?? "",
        deliverable: line.deliverable ?? "",
        effortDays: numberInput(line.effortDays),
        descriptionHtml: line.descriptionHtml ?? "",
        // La quantità del documento è sempre 1: una riga importata dal form
        // classico con quantità diversa conserva comunque il proprio totale.
        unitPrice: numberInput(roundMoney(line.quantity * line.unitPrice)),
        discountAmount: line.discountAmount,
        taxRate: line.taxRate,
        description: line.descriptionHtml ? "" : (line.description ?? ""),
      })),
    timelineItems: quote.timelineItems.map<TimelineRowState>((item) => ({
      key: nextLocalKey("tempistica"),
      label: item.label,
      period: item.period,
    })),
    sectionsConfig: [...configured, ...missing],
    clauses: [...quote.clauses]
      .sort((a, b) => a.position - b.position)
      .map<ClauseState>((clause) => ({
        key: nextLocalKey("clausola"),
        id: clause.id,
        sourceTemplateId: clause.sourceTemplateId ?? undefined,
        title: clause.title,
        bodyHtml: clause.bodyHtml,
      })),
  };
}

// --- Riordino ---------------------------------------------------------------

/**
 * Sposta l'elemento da `from` a `to`. Indici fuori intervallo o spostamento
 * nullo restituiscono l'array ORIGINALE: chi chiama può confrontare per
 * identità ed evitare un salvataggio che non cambia nulla.
 */
export function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to) return items;
  if (from < 0 || from >= items.length) return items;
  if (to < 0 || to >= items.length) return items;
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** Riordino da tastiera: "su" è `delta` -1, "giù" +1. */
export function moveBy<T>(items: T[], index: number, delta: number): T[] {
  return moveItem(items, index, index + delta);
}

// --- Numeri digitati --------------------------------------------------------

/**
 * Numero da un campo di testo. La virgola vale come separatore decimale (chi
 * scrive in italiano la usa), il vuoto e il non-numero danno `undefined`: un
 * valore a metà non deve far fallire la validazione e bloccare
 * l'autosalvataggio di tutto il resto del documento.
 */
export function parseNumberInput(value: string): number | undefined {
  const normalized = value.trim().replace(",", ".");
  if (!normalized) return undefined;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Importo: campo vuoto → 0. Mai negativo (`unitPrice` ha `min(0)` a schema). */
export function parseAmountInput(value: string): number {
  return Math.max(0, roundMoney(parseNumberInput(value) ?? 0));
}

/** Giornate: campo vuoto → `undefined` (la fase non dichiara una stima). */
export function parseDaysInput(value: string): number | undefined {
  const parsed = parseNumberInput(value);
  if (parsed === undefined) return undefined;
  // Limiti dello schema (0…9999,99): si stringe qui invece di far fallire il
  // salvataggio su un valore digitato per sbaglio.
  return Math.min(9999.99, Math.max(0, parsed));
}

// --- Payload di salvataggio -------------------------------------------------

export interface PayloadLine {
  id?: string;
  title: string;
  subtitle?: string;
  deliverable?: string;
  description?: string;
  descriptionHtml?: string;
  effortDays?: number;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  discountAmount: number;
}

export interface PayloadClause {
  id?: string;
  sourceTemplateId?: string;
  title: string;
  bodyHtml: string;
  position: number;
}

export interface QuoteDocumentPayload {
  title: string;
  subtitle: string;
  subject: string;
  clientId: string;
  issueDate: string;
  validUntil: string;
  introHtml: string;
  lines: PayloadLine[];
  timelineItems: { label: string; period: string }[];
  sectionsConfig: {
    key: string;
    title?: string;
    enabled: boolean;
    position: number;
    contentHtml?: string;
  }[];
  clauses: PayloadClause[];
  expectedUpdatedAt: string;
}

/**
 * Richiesta di salvataggio: il payload più le chiavi locali delle righe che vi
 * sono finite, in ordine di posizione. Le chiavi non partono verso il server —
 * servono al ritorno, per capire a quale riga dello stato appartiene ogni id
 * appena creato (vedi `reconcileSavedIds`).
 */
export interface DocumentSaveRequest {
  payload: QuoteDocumentPayload;
  sentLineKeys: string[];
  sentClauseKeys: string[];
}

/**
 * Payload di salvataggio: il documento INTERO a ogni invio, mai un diff.
 * `updateQuoteDocument` è un aggiornamento parziale, quindi ciò che non compare
 * qui (`notes`/`terms` collaborativi, stato, sconto e aliquota di testata) non
 * viene toccato.
 *
 * Le righe incomplete NON vengono inviate: `quoteLineSchema` pretende un
 * titolo, `timelineItemSchema` etichetta e periodo, `quoteClauseSchema` titolo
 * e testo. Una riga appena aggiunta è vuota per costruzione, e far fallire la
 * validazione dell'intero documento per questo significherebbe bloccare
 * l'autosalvataggio di tutto il resto mentre si scrive.
 */
export function buildSaveRequest(
  state: QuoteEditorState,
  expectedUpdatedAt: string,
): DocumentSaveRequest {
  const lines: PayloadLine[] = [];
  const sentLineKeys: string[] = [];
  for (const phase of state.lines) {
    const title = phase.title.trim();
    if (!title) continue;
    const subtitle = phase.subtitle.trim();
    const deliverable = phase.deliverable.trim();
    const effortDays = parseDaysInput(phase.effortDays);
    sentLineKeys.push(phase.key);
    lines.push({
      ...(phase.id ? { id: phase.id } : {}),
      title,
      ...(subtitle ? { subtitle } : {}),
      ...(deliverable ? { deliverable } : {}),
      ...(phase.descriptionHtml
        ? { descriptionHtml: phase.descriptionHtml }
        : phase.description
          ? { description: phase.description }
          : {}),
      ...(effortDays !== undefined ? { effortDays } : {}),
      // Il documento ragiona per fasi: la quantità è sempre 1 e l'importo della
      // fase è il prezzo unitario (`quoteLineSchema` pretende quantità > 0).
      quantity: 1,
      unitPrice: parseAmountInput(phase.unitPrice),
      taxRate: phase.taxRate,
      discountAmount: phase.discountAmount,
    });
  }

  const clauses: PayloadClause[] = [];
  const sentClauseKeys: string[] = [];
  for (const clause of state.clauses) {
    const title = clause.title.trim();
    if (!title || !clause.bodyHtml.trim()) continue;
    clauses.push({
      ...(clause.id ? { id: clause.id } : {}),
      ...(clause.sourceTemplateId
        ? { sourceTemplateId: clause.sourceTemplateId }
        : {}),
      title,
      bodyHtml: clause.bodyHtml,
      position: clauses.length,
    });
    sentClauseKeys.push(clause.key);
  }

  const timelineItems = state.timelineItems
    .map((item) => ({ label: item.label.trim(), period: item.period.trim() }))
    .filter((item) => item.label && item.period);

  return {
    payload: {
      title: state.title,
      subtitle: state.subtitle,
      subject: state.subject,
      clientId: state.clientId,
      issueDate: state.issueDate,
      validUntil: state.validUntil,
      introHtml: state.introHtml,
      lines,
      timelineItems,
      sectionsConfig: state.sectionsConfig.map((section, position) => ({
        key: section.key,
        ...(section.title.trim() ? { title: section.title.trim() } : {}),
        enabled: section.enabled,
        position,
        ...(section.contentHtml ? { contentHtml: section.contentHtml } : {}),
      })),
      clauses,
      expectedUpdatedAt,
    },
    sentLineKeys,
    sentClauseKeys,
  };
}

// --- Riconciliazione degli id -----------------------------------------------

/** Riga salvata come la rimanda l'azione: solo id e posizione. */
export interface SavedRow {
  id: string;
  position: number;
}

/**
 * Riporta nello stato gli id che ESISTONO SOLO SUL DATABASE.
 *
 * Fasi e clausole nuove partono senza id: il repository fa il diff per id, e
 * senza questo passaggio ogni salvataggio successivo le vedrebbe ancora come
 * nuove, cancellando e ricreando le righe (perdendo gli id ad ogni battuta).
 *
 * Due regole, entrambe pensate per non calpestare ciò che si sta scrivendo:
 *
 * 1. si tocca SOLO il campo `id`, mai il testo — fra la partenza del
 *    salvataggio e la risposta l'utente ha continuato a digitare;
 * 2. l'aggancio è la chiave locale della riga alla posizione inviata, non
 *    l'indice corrente: se nel frattempo l'ordine è cambiato o una riga è stata
 *    aggiunta, l'id finisce comunque sulla riga giusta.
 *
 * Una riga NON inviata (incompleta) che aveva un id lo perde: il salvataggio
 * l'ha rimossa dal database, e tenerselo farebbe fallire il salvataggio
 * successivo con "riga non appartenente al preventivo".
 */
export function reconcileSavedIds<T extends { key: string; id?: string }>(
  items: T[],
  sentKeys: string[],
  saved: SavedRow[] | undefined,
): T[] {
  if (!saved) return items;
  const sent = new Set(sentKeys);
  const idByKey = new Map<string, string>();
  for (const row of saved) {
    const key = sentKeys[row.position];
    if (key !== undefined) idByKey.set(key, row.id);
  }

  let changed = false;
  const next = items.map((item) => {
    if (!sent.has(item.key)) {
      if (item.id === undefined) return item;
      changed = true;
      return { ...item, id: undefined };
    }
    if (item.id !== undefined) return item;
    const id = idByKey.get(item.key);
    if (!id) return item;
    changed = true;
    return { ...item, id };
  });
  return changed ? next : items;
}

// --- Anteprima --------------------------------------------------------------

/** Importo di una fase: quantità 1, meno l'eventuale sconto di riga. */
export function phaseAmount(phase: PhaseState): number {
  return roundMoney(parseAmountInput(phase.unitPrice) - phase.discountAmount);
}

/** Fasi nella forma che il renderer si aspetta (`QuoteDocSourceLine`). */
export function previewLines(phases: PhaseState[]): QuoteDocSourceLine[] {
  return phases.map((phase, position) => ({
    position,
    title: phase.title,
    subtitle: phase.subtitle || null,
    deliverable: phase.deliverable || null,
    descriptionHtml: phase.descriptionHtml || null,
    effortDays: parseDaysInput(phase.effortDays) ?? null,
    lineTotal: phaseAmount(phase),
  }));
}

/** Somma delle giornate dichiarate; `null` se nessuna fase ne dichiara. */
export function totalEffortDays(phases: PhaseState[]): number | null {
  const days = phases
    .map((phase) => parseDaysInput(phase.effortDays))
    .filter((value): value is number => value !== undefined);
  if (days.length === 0) return null;
  return roundMoney(days.reduce((acc, value) => acc + value, 0));
}

/** Campi fiscali del preventivo che l'editor non modifica ma deve rispettare. */
export interface QuoteFiscalFields {
  discountAmount: number;
  issuerTaxRegime: string;
  contributoPrevidenzialeRate: number;
  taxRate: number;
  marcaDaBolloApplied: boolean;
  marcaDaBolloAmount: number;
}

/**
 * Totali dell'anteprima, calcolati nel browser mentre si scrive.
 *
 * Non sono una seconda implementazione: si riusa `computeDocumentTotals`, la
 * stessa funzione che il service chiama prima di scrivere sul database (è
 * framework-free apposta). Qui cambia solo l'imponibile — quello delle fasi in
 * lavorazione invece di quello salvato — mentre regime, aliquota, contributo e
 * marca da bollo restano quelli del preventivo: l'editor non li tocca.
 *
 * Sui preventivi contributo previdenziale e marca da bollo valgono sempre 0 e
 * `false` (sono concetti da fattura, vedi `computeQuote`): passarli comunque
 * tiene la funzione onesta se un giorno cambiasse, e oggi dà esattamente il
 * totale che il salvataggio successivo scriverà.
 */
export function computePreviewTotals(
  phases: PhaseState[],
  quote: QuoteFiscalFields,
): DocumentTotals {
  return computeDocumentTotals({
    subtotalAmount: sumMoney(phases.map(phaseAmount)),
    discountAmount: quote.discountAmount,
    issuerTaxRegime:
      quote.issuerTaxRegime === "forfettario" ? "forfettario" : "ordinario",
    contributoPrevidenzialeRate: quote.contributoPrevidenzialeRate,
    taxRate: quote.taxRate,
    marcaDaBolloApplied: quote.marcaDaBolloApplied,
    marcaDaBolloAmount: quote.marcaDaBolloAmount,
  });
}
