/**
 * Modello Yjs delle note "Foglio" (BOARD-46). Framework-free come canvas.ts:
 * lo usano il client (griglia) e il sidecar (proiezione su Note.content).
 *
 * Struttura del doc:
 * - `rows`, `cols`: Y.Array con gli id stabili, nell'ordine di visualizzazione;
 * - `inputs`: Y.Map `rowId:colId` → testo scritto nella cella (formule in
 *   forma salvata, vedi sheet-formula.ts);
 * - `styles`: Y.Map `rowId:colId` → formattazione (oggetto intero);
 * - `colWidths`: Y.Map colId → larghezza in px.
 *
 * Testo e formattazione stanno in due mappe separate perché due persone che
 * nello stesso momento scrivono e colorano la stessa cella non si
 * sovrascrivano a vicenda: ognuna è "vince l'ultimo" solo sul proprio campo.
 * Inserire/eliminare righe tocca solo gli array degli id: nessuna cella si
 * sposta e nessuna formula va riscritta.
 *
 * Una cella scritta da qualcuno mentre un altro elimina la sua riga resta
 * orfana nella mappa: `sheetFromDoc` (via normalizeSheet) la ignora.
 */
import * as Y from "yjs";
import {
  SHEET_MAX_COLS,
  SHEET_MAX_ROWS,
  cellKey,
  clampColWidth,
  newSheetId,
  normalizeSheet,
  sanitizeStyle,
  serializeSheet,
  type SheetCell,
  type SheetSnapshot,
  type SheetStyle,
} from "@/lib/sheet/sheet-model";

export const SHEET_ROWS_KEY = "rows";
export const SHEET_COLS_KEY = "cols";
export const SHEET_INPUTS_KEY = "inputs";
export const SHEET_STYLES_KEY = "styles";
export const SHEET_COL_WIDTHS_KEY = "colWidths";

function parts(ydoc: Y.Doc) {
  return {
    rows: ydoc.getArray<string>(SHEET_ROWS_KEY),
    cols: ydoc.getArray<string>(SHEET_COLS_KEY),
    inputs: ydoc.getMap<string>(SHEET_INPUTS_KEY),
    styles: ydoc.getMap<SheetStyle>(SHEET_STYLES_KEY),
    colWidths: ydoc.getMap<number>(SHEET_COL_WIDTHS_KEY),
  };
}

/** Doc mai seminato (nessuna riga): va riempito da Note.content. */
export function isSheetDocEmpty(ydoc: Y.Doc): boolean {
  return parts(ydoc).rows.length === 0;
}

/**
 * Semina un doc vuoto con un foglio (al primo sync, da Note.content). No-op
 * se il doc ha già delle righe. Due client che seminano davvero insieme
 * (nessuno vede ancora il lavoro dell'altro) partono dallo stesso
 * Note.content, quindi dagli stessi id: le righe doppie che ne nascono hanno
 * id ripetuti e `normalizeSheet` le scarta.
 */
export function seedSheetDoc(ydoc: Y.Doc, sheet: SheetSnapshot): void {
  if (!isSheetDocEmpty(ydoc)) return;
  const p = parts(ydoc);
  ydoc.transact(() => {
    p.rows.push(sheet.rows);
    p.cols.push(sheet.cols);
    for (const [colId, width] of Object.entries(sheet.colWidths)) p.colWidths.set(colId, width);
  });
  inChunks(ydoc, Object.entries(sheet.cells), ([key, cell]) => {
    if (cell.input !== undefined) p.inputs.set(key, cell.input);
    if (cell.style) p.styles.set(key, cell.style);
  });
}

/**
 * Celle per transazione nelle scritture in blocco. Ogni transazione diventa un
 * messaggio verso il sidecar, che rifiuta i frame oltre 1 MB (maxPayload in
 * services/collab/index.ts): un foglio pieno scritto in un colpo solo lo
 * supererebbe e la connessione verrebbe chiusa.
 */
const CELLS_PER_TRANSACTION = 1000;

function inChunks<T>(ydoc: Y.Doc, items: readonly T[], write: (item: T) => void): void {
  for (let i = 0; i < items.length; i += CELLS_PER_TRANSACTION) {
    ydoc.transact(() => {
      for (const item of items.slice(i, i + CELLS_PER_TRANSACTION)) write(item);
    });
  }
}

/** Fotografia normalizzata del foglio nel doc. */
export function sheetFromDoc(ydoc: Y.Doc): SheetSnapshot {
  const p = parts(ydoc);
  const cells: Record<string, SheetCell> = {};
  p.inputs.forEach((input, key) => {
    cells[key] = { input };
  });
  p.styles.forEach((style, key) => {
    cells[key] = { ...cells[key], style };
  });
  return normalizeSheet({
    rows: p.rows.toArray(),
    cols: p.cols.toArray(),
    cells,
    colWidths: p.colWidths.toJSON(),
  });
}

/** Proiezione per la colonna origine (Note.content). */
export function sheetSnapshotJson(ydoc: Y.Doc): string {
  return serializeSheet(sheetFromDoc(ydoc));
}

/** Scrive (o svuota, con stringa vuota/null) il testo di una cella. */
export function setCellInput(ydoc: Y.Doc, rowId: string, colId: string, input: string | null): void {
  const { inputs } = parts(ydoc);
  const key = cellKey(rowId, colId);
  if (!input) {
    if (inputs.has(key)) inputs.delete(key);
    return;
  }
  if (inputs.get(key) !== input) inputs.set(key, input);
}

/**
 * Applica una modifica di formattazione a più celle in una transazione.
 * `patch` si fonde con lo stile esistente; un campo `undefined` lo toglie.
 */
export function patchCellStyles(
  ydoc: Y.Doc,
  keys: readonly string[],
  patch: Partial<Record<keyof SheetStyle, unknown>>,
): void {
  const { styles } = parts(ydoc);
  inChunks(ydoc, keys, (key) => {
    const merged: Record<string, unknown> = { ...styles.get(key) };
    for (const [field, value] of Object.entries(patch)) {
      if (value === undefined) delete merged[field];
      else merged[field] = value;
    }
    const clean = sanitizeStyle(merged);
    if (clean) styles.set(key, clean);
    else if (styles.has(key)) styles.delete(key);
  });
}

/** Scrittura di una cella in blocco: `style` undefined = invariata, null = tolta. */
export interface CellWrite {
  key: string;
  input: string | null;
  style?: SheetStyle | null;
}

/** Scrive molte celle (incolla, cancella selezione) in transazioni a blocchi. */
export function applyCellWrites(ydoc: Y.Doc, writes: readonly CellWrite[]): void {
  const { inputs, styles } = parts(ydoc);
  inChunks(ydoc, writes, ({ key, input, style }) => {
    if (input) {
      if (inputs.get(key) !== input) inputs.set(key, input);
    } else if (inputs.has(key)) {
      inputs.delete(key);
    }
    if (style === null) {
      if (styles.has(key)) styles.delete(key);
    } else if (style !== undefined) {
      const clean = sanitizeStyle(style);
      if (clean) styles.set(key, clean);
      else if (styles.has(key)) styles.delete(key);
    }
  });
}

/**
 * Annulla/ripeti del foglio: segue solo le modifiche fatte da questo client
 * (le transazioni senza origine), mai quelle arrivate dagli altri. Va creato
 * dopo la semina, altrimenti "annulla" toglierebbe il foglio intero.
 */
export function sheetUndoManager(ydoc: Y.Doc): Y.UndoManager {
  const p = parts(ydoc);
  return new Y.UndoManager([p.rows, p.cols, p.inputs, p.styles, p.colWidths], { captureTimeout: 400 });
}

/** Inserisce righe vuote alla posizione `index`; rispetta il limite. Ritorna gli id creati. */
export function insertRows(ydoc: Y.Doc, index: number, count = 1): string[] {
  const { rows } = parts(ydoc);
  const n = Math.max(0, Math.min(count, SHEET_MAX_ROWS - rows.length));
  const ids = Array.from({ length: n }, newSheetId);
  if (ids.length > 0) rows.insert(Math.max(0, Math.min(index, rows.length)), ids);
  return ids;
}

/** Come `insertRows`, per le colonne. */
export function insertCols(ydoc: Y.Doc, index: number, count = 1): string[] {
  const { cols } = parts(ydoc);
  const n = Math.max(0, Math.min(count, SHEET_MAX_COLS - cols.length));
  const ids = Array.from({ length: n }, newSheetId);
  if (ids.length > 0) cols.insert(Math.max(0, Math.min(index, cols.length)), ids);
  return ids;
}

/** Toglie da un Y.Array gli id dati, cercandone la posizione attuale (non quella vista prima). */
function removeIds(array: Y.Array<string>, ids: ReadonlySet<string>): void {
  const current = array.toArray();
  for (let i = current.length - 1; i >= 0; i--) {
    if (ids.has(current[i])) array.delete(i, 1);
  }
}

function deleteCellsWhere(ydoc: Y.Doc, match: (rowId: string, colId: string) => boolean): void {
  const { inputs, styles } = parts(ydoc);
  for (const map of [inputs, styles] as Y.Map<unknown>[]) {
    for (const key of [...map.keys()]) {
      const [rowId, colId] = key.split(":");
      if (match(rowId, colId)) map.delete(key);
    }
  }
}

/**
 * Elimina righe e le loro celle. Lascia sempre almeno una riga: un foglio
 * senza righe sarebbe indistinguibile da un doc mai seminato.
 */
export function deleteRows(ydoc: Y.Doc, rowIds: readonly string[]): void {
  const { rows } = parts(ydoc);
  const ids = new Set(rowIds.filter((id) => rows.toArray().includes(id)));
  if (ids.size === 0 || ids.size >= rows.length) return;
  ydoc.transact(() => {
    removeIds(rows, ids);
    deleteCellsWhere(ydoc, (rowId) => ids.has(rowId));
  });
}

/** Come `deleteRows`, per le colonne (con le loro larghezze). */
export function deleteCols(ydoc: Y.Doc, colIds: readonly string[]): void {
  const { cols, colWidths } = parts(ydoc);
  const ids = new Set(colIds.filter((id) => cols.toArray().includes(id)));
  if (ids.size === 0 || ids.size >= cols.length) return;
  ydoc.transact(() => {
    removeIds(cols, ids);
    deleteCellsWhere(ydoc, (_rowId, colId) => ids.has(colId));
    for (const id of ids) colWidths.delete(id);
  });
}

export function setColWidth(ydoc: Y.Doc, colId: string, width: number): void {
  parts(ydoc).colWidths.set(colId, clampColWidth(width));
}
