/**
 * Modello dati delle note "Foglio" (BOARD-46).
 *
 * Framework-free (niente React, Next o Prisma): lo usano l'app, il sidecar
 * collab (proiezione su Note.content) e i tool dell'agente.
 *
 * Righe e colonne hanno un id stabile; l'ordine sta in due array. Le celle
 * sono indicizzate per `rowId:colId`, non per posizione: inserire o togliere
 * una riga non sposta nessuna cella e, siccome anche le formule puntano agli
 * id (vedi sheet-formula.ts), non c'è nessun riferimento da riscrivere. È ciò
 * che rende sicura la modifica contemporanea via Yjs (vedi collab/sheet.ts).
 */

/** Limiti del foglio: tengono semplice la griglia e lo stato sotto il MB del sidecar. */
export const SHEET_MAX_ROWS = 500;
export const SHEET_MAX_COLS = 26;

/** Dimensioni di un foglio nuovo. */
export const SHEET_DEFAULT_ROWS = 30;
export const SHEET_DEFAULT_COLS = 8;

export const SHEET_DEFAULT_COL_WIDTH = 120;
export const SHEET_MIN_COL_WIDTH = 40;
export const SHEET_MAX_COL_WIDTH = 600;

/** Formati numero predefiniti (niente codici di formato Excel). */
export const SHEET_NUMBER_FORMATS = [
  "general",
  "integer",
  "decimal2",
  "eur",
  "percent",
  "date",
] as const;
export type SheetNumberFormat = (typeof SHEET_NUMBER_FORMATS)[number];

export const SHEET_ALIGNS = ["left", "center", "right"] as const;
export type SheetAlign = (typeof SHEET_ALIGNS)[number];

/** Formattazione di una cella. Campi assenti = valore di default. */
export interface SheetStyle {
  bold?: boolean;
  italic?: boolean;
  /** Colore del testo, `#rrggbb`. */
  color?: string;
  /** Colore di sfondo, `#rrggbb`. */
  bg?: string;
  /** Assente = automatico (numeri a destra, testo a sinistra). */
  align?: SheetAlign;
  /** Assente = "general". */
  format?: SheetNumberFormat;
}

/**
 * Una cella: `input` è ciò che l'utente ha scritto, così com'è salvato. Per
 * una formula è il testo in forma interna (riferimenti per id, vedi
 * sheet-formula.ts), mai il risultato: i valori si calcolano sempre.
 */
export interface SheetCell {
  input?: string;
  style?: SheetStyle;
}

/** Fotografia completa del foglio: è anche il formato di Note.content. */
export interface SheetSnapshot {
  /** Versione del formato, per poterlo far evolvere. */
  v: 1;
  rows: string[];
  cols: string[];
  /** Chiave `rowId:colId` (vedi `cellKey`). */
  cells: Record<string, SheetCell>;
  /** Larghezza in px per colonna; assente = `SHEET_DEFAULT_COL_WIDTH`. */
  colWidths: Record<string, number>;
}

export function cellKey(rowId: string, colId: string): string {
  return `${rowId}:${colId}`;
}

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/**
 * Id di riga/colonna: 8 caratteri [a-z0-9] casuali. Brevi perché compaiono
 * in ogni chiave di cella e in ogni riferimento di formula; con poche
 * centinaia di righe per foglio la collisione è trascurabile.
 */
export function newSheetId(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  let id = "";
  for (const b of bytes) id += ID_ALPHABET[b % ID_ALPHABET.length];
  return id;
}

const SHEET_ID_RE = /^[a-z0-9]{1,32}$/;

/** Lettera della colonna (0 → A, 25 → Z, 26 → AA): oltre Z serve solo per robustezza. */
export function columnLabel(index: number): string {
  let n = index + 1;
  let label = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

/** Inverso di `columnLabel` ("A" → 0); -1 se non è una lettera di colonna. */
export function columnIndex(label: string): number {
  if (!/^[A-Z]+$/.test(label)) return -1;
  let n = 0;
  for (const ch of label) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Foglio vuoto di dimensioni date (di default quelle di un foglio nuovo). */
export function emptySheet(
  rows = SHEET_DEFAULT_ROWS,
  cols = SHEET_DEFAULT_COLS,
): SheetSnapshot {
  return {
    v: 1,
    rows: Array.from({ length: rows }, newSheetId),
    cols: Array.from({ length: cols }, newSheetId),
    cells: {},
    colWidths: {},
  };
}

const COLOR_RE = /^#[0-9a-f]{6}$/i;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Stile ripulito: tiene solo i campi noti con valori validi; undefined se vuoto. */
export function sanitizeStyle(raw: unknown): SheetStyle | undefined {
  if (!isRecord(raw)) return undefined;
  const style: SheetStyle = {};
  if (raw.bold === true) style.bold = true;
  if (raw.italic === true) style.italic = true;
  if (typeof raw.color === "string" && COLOR_RE.test(raw.color)) style.color = raw.color.toLowerCase();
  if (typeof raw.bg === "string" && COLOR_RE.test(raw.bg)) style.bg = raw.bg.toLowerCase();
  if ((SHEET_ALIGNS as readonly unknown[]).includes(raw.align)) style.align = raw.align as SheetAlign;
  if ((SHEET_NUMBER_FORMATS as readonly unknown[]).includes(raw.format) && raw.format !== "general") {
    style.format = raw.format as SheetNumberFormat;
  }
  return Object.keys(style).length > 0 ? style : undefined;
}

/** Cella ripulita; undefined se non contiene niente (né testo né stile). */
export function sanitizeCell(raw: unknown): SheetCell | undefined {
  if (!isRecord(raw)) return undefined;
  const cell: SheetCell = {};
  if (typeof raw.input === "string" && raw.input !== "") cell.input = raw.input;
  const style = sanitizeStyle(raw.style);
  if (style) cell.style = style;
  return cell.input !== undefined || cell.style ? cell : undefined;
}

function uniqueIds(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const id of raw) {
    if (typeof id === "string" && SHEET_ID_RE.test(id)) seen.add(id);
    if (seen.size === max) break;
  }
  return [...seen];
}

/**
 * Normalizza un foglio arrivato da fuori (Note.content, stato Yjs, input
 * dell'utente): id validi e senza doppioni, limiti rispettati, celle e
 * larghezze solo di righe/colonne esistenti. Ciò che non è riconoscibile come
 * foglio diventa un foglio vuoto della dimensione di default.
 */
export function normalizeSheet(raw: unknown): SheetSnapshot {
  if (!isRecord(raw)) return emptySheet();
  const rows = uniqueIds(raw.rows, SHEET_MAX_ROWS);
  const cols = uniqueIds(raw.cols, SHEET_MAX_COLS);
  if (rows.length === 0 || cols.length === 0) return emptySheet();
  const rowSet = new Set(rows);
  const colSet = new Set(cols);

  const cells: Record<string, SheetCell> = {};
  if (isRecord(raw.cells)) {
    for (const [key, value] of Object.entries(raw.cells)) {
      const [rowId, colId, extra] = key.split(":");
      if (extra !== undefined || !rowSet.has(rowId) || !colSet.has(colId)) continue;
      const cell = sanitizeCell(value);
      if (cell) cells[key] = cell;
    }
  }

  const colWidths: Record<string, number> = {};
  if (isRecord(raw.colWidths)) {
    for (const [colId, width] of Object.entries(raw.colWidths)) {
      if (!colSet.has(colId) || typeof width !== "number" || !Number.isFinite(width)) continue;
      colWidths[colId] = clampColWidth(width);
    }
  }

  return { v: 1, rows, cols, cells, colWidths };
}

export function clampColWidth(width: number): number {
  return Math.round(Math.min(SHEET_MAX_COL_WIDTH, Math.max(SHEET_MIN_COL_WIDTH, width)));
}

/**
 * Come `parseSheetContent`, ma senza ripiego: null se il testo non è il JSON
 * di un foglio. Serve dove un contenuto rotto va rifiutato invece di diventare
 * un foglio vuoto (salvataggio di un foglio esistente).
 */
export function parseSheetContentStrict(content: string): SheetSnapshot | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }
  // Senza almeno una riga e una colonna valide normalizeSheet ripiegherebbe
  // su un foglio vuoto: qui invece è un contenuto da rifiutare.
  if (!isRecord(parsed)) return null;
  if (uniqueIds(parsed.rows, 1).length === 0 || uniqueIds(parsed.cols, 1).length === 0) return null;
  return normalizeSheet(parsed);
}

/** Legge Note.content: JSON non valido o assente = foglio vuoto. */
export function parseSheetContent(content: string | null | undefined): SheetSnapshot {
  if (!content) return emptySheet();
  try {
    return normalizeSheet(JSON.parse(content));
  } catch {
    return emptySheet();
  }
}

export function serializeSheet(sheet: SheetSnapshot): string {
  return JSON.stringify(sheet);
}
