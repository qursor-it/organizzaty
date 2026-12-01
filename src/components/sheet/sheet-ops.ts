/**
 * Logica della griglia del foglio senza React: selezione, cosa diventa il
 * testo confermato in una cella, copia/incolla. Separata dal componente per
 * poterla testare senza DOM.
 */
import {
  formulaToDisplay,
  formulaToStored,
  offsetDisplayFormula,
  type SheetAxes,
} from "@/lib/sheet/sheet-formula";
import { SHEET_FUNCTIONS } from "@/lib/sheet/sheet-functions";
import { cellKey, type SheetSnapshot, type SheetStyle } from "@/lib/sheet/sheet-model";
import { formatValue, isFormulaInput, parseInput, type SheetValue } from "@/lib/sheet/sheet-values";

// ── Selezione ───────────────────────────────────────────────────────────────

export interface CellPos {
  row: number;
  col: number;
}

/** Selezione: `anchor` è dove è partita, `focus` dove è arrivata (la cella attiva resta l'anchor). */
export interface Selection {
  anchor: CellPos;
  focus: CellPos;
}

export interface Bounds {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export function selectionBounds(sel: Selection): Bounds {
  return {
    top: Math.min(sel.anchor.row, sel.focus.row),
    bottom: Math.max(sel.anchor.row, sel.focus.row),
    left: Math.min(sel.anchor.col, sel.focus.col),
    right: Math.max(sel.anchor.col, sel.focus.col),
  };
}

export function inBounds(b: Bounds, row: number, col: number): boolean {
  return row >= b.top && row <= b.bottom && col >= b.left && col <= b.right;
}

export function clampPos(pos: CellPos, rows: number, cols: number): CellPos {
  return {
    row: Math.max(0, Math.min(rows - 1, pos.row)),
    col: Math.max(0, Math.min(cols - 1, pos.col)),
  };
}

/** Chiavi `rowId:colId` delle celle nella selezione. */
export function keysInBounds(sheet: SheetSnapshot, b: Bounds): string[] {
  const keys: string[] = [];
  for (let r = b.top; r <= b.bottom && r < sheet.rows.length; r++) {
    for (let c = b.left; c <= b.right && c < sheet.cols.length; c++) {
      keys.push(cellKey(sheet.rows[r], sheet.cols[c]));
    }
  }
  return keys;
}

// ── Input della cella ───────────────────────────────────────────────────────

/** Testo da mostrare nell'editor della cella (formule in A1). */
export function editableInput(sheet: SheetSnapshot, key: string): string {
  const input = sheet.cells[key]?.input ?? "";
  return isFormulaInput(input) ? formulaToDisplay(input, sheet) : input;
}

export interface CommittedInput {
  /** Testo da salvare (null = cella vuota). */
  input: string | null;
  /** Formato da applicare se la cella non ne ha già uno (es. "10%" → percentuale). */
  format?: "percent" | "eur" | "date";
}

/** Testo confermato dall'utente → cosa salvare nella cella. */
export function commitInput(text: string, axes: SheetAxes): CommittedInput {
  if (text === "") return { input: null };
  if (isFormulaInput(text)) return { input: formulaToStored(text, axes) };
  const { hint } = parseInput(text);
  return hint ? { input: text, format: hint } : { input: text };
}

/**
 * Funzione di cui si sta scrivendo un argomento (l'ultima parentesi aperta e
 * non chiusa), per mostrarne la sintassi sotto la barra della formula.
 */
export function activeFunctionHint(text: string): (typeof SHEET_FUNCTIONS)[number] | null {
  if (!isFormulaInput(text)) return null;
  let depth = 0;
  let inString = false;
  for (let i = text.length - 1; i >= 1; i--) {
    const ch = text[i];
    if (ch === '"') inString = !inString;
    if (inString) continue;
    if (ch === ")") depth++;
    else if (ch === "(") {
      if (depth > 0) {
        depth--;
        continue;
      }
      const name = /[A-Za-zÀ-ÿ.]+$/.exec(text.slice(0, i))?.[0]?.toUpperCase();
      if (!name) return null;
      return SHEET_FUNCTIONS.find((f) => f.it === name || f.en === name) ?? null;
    }
  }
  return null;
}

/**
 * Durante la scrittura di una formula, un clic su una cella inserisce il suo
 * riferimento invece di confermare: vale quando il testo finisce con un
 * operatore, una parentesi aperta o un separatore (dove ci si aspetta un
 * argomento), come in Excel.
 */
export function acceptsReference(text: string): boolean {
  return isFormulaInput(text) || text === "="
    ? /[=+\-*/^&(;:<>]\s*$/.test(text)
    : false;
}

// ── Appunti ─────────────────────────────────────────────────────────────────

/** Testo separato da tabulazioni (quello che Excel e Sheets scambiano). */
export function toTsv(grid: readonly (readonly string[])[]): string {
  const field = (v: string) => (/[\t\n\r"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return grid.map((row) => row.map(field).join("\t")).join("\n");
}

/** Inverso di `toTsv`, tollerante: campi fra virgolette con a capo, \r\n, a capo finale. */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let i = 0;
  let quoted = false;
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 2;
        continue;
      }
      if (ch === '"') {
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      i++;
      continue;
    }
    if (ch === "\t") {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += ch;
    i++;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Copia interna: tiene formule (in A1) e formattazione, per l'incolla nello stesso foglio. */
export interface SheetClip {
  tsv: string;
  origin: CellPos;
  cells: { input: string; style?: SheetStyle }[][];
}

/** Copia della selezione: TSV dei valori mostrati (per fuori) + celle complete (per dentro). */
export function copyBounds(sheet: SheetSnapshot, values: Map<string, SheetValue>, b: Bounds): SheetClip {
  const shown: string[][] = [];
  const cells: SheetClip["cells"] = [];
  for (let r = b.top; r <= b.bottom; r++) {
    const shownRow: string[] = [];
    const cellRow: SheetClip["cells"][number] = [];
    for (let c = b.left; c <= b.right; c++) {
      const key = cellKey(sheet.rows[r], sheet.cols[c]);
      const style = sheet.cells[key]?.style;
      shownRow.push(formatValue(values.get(key) ?? null, style?.format));
      cellRow.push({ input: editableInput(sheet, key), style });
    }
    shown.push(shownRow);
    cells.push(cellRow);
  }
  return { tsv: toTsv(shown), origin: { row: b.top, col: b.left }, cells };
}

export interface PasteWrite {
  row: number;
  col: number;
  input: string | null;
  /** undefined = formattazione invariata; null = togli la formattazione. */
  style?: SheetStyle | null;
}

/**
 * Cosa scrivere incollando `text` con la cella attiva in `target`. Se il
 * testo è quello dell'ultima copia interna, si incollano formule (spostate
 * come in Excel) e formattazione; altrimenti è testo da fuori, cella per
 * cella. Le celle oltre il foglio si scartano: chi chiama aggiunge prima le
 * righe/colonne che servono (vedi `pasteSize`).
 */
export function planPaste(
  text: string,
  target: CellPos,
  clip: SheetClip | null,
  axes: SheetAxes,
): PasteWrite[] {
  const writes: PasteWrite[] = [];
  const fits = (r: number, c: number) => r < axes.rows.length && c < axes.cols.length;
  if (clip && clip.tsv === text) {
    const dRow = target.row - clip.origin.row;
    const dCol = target.col - clip.origin.col;
    clip.cells.forEach((row, i) =>
      row.forEach((cell, j) => {
        const r = target.row + i;
        const c = target.col + j;
        if (!fits(r, c)) return;
        const shifted = isFormulaInput(cell.input)
          ? offsetDisplayFormula(cell.input, dRow, dCol, axes)
          : cell.input;
        writes.push({ row: r, col: c, input: commitInput(shifted, axes).input, style: cell.style ?? null });
      }),
    );
    return writes;
  }
  parseTsv(text).forEach((row, i) =>
    row.forEach((value, j) => {
      const r = target.row + i;
      const c = target.col + j;
      if (!fits(r, c)) return;
      // Da fuori arrivano valori, mai formule: un "=" iniziale resta testo.
      writes.push({ row: r, col: c, input: value === "" ? null : value.startsWith("=") ? `'${value}` : value });
    }),
  );
  return writes;
}

/** Righe e colonne occupate da un incolla (per aggiungere prima quelle che mancano). */
export function pasteSize(text: string, clip: SheetClip | null): { rows: number; cols: number } {
  const grid = clip && clip.tsv === text ? clip.cells : parseTsv(text);
  return { rows: grid.length, cols: Math.max(0, ...grid.map((r) => r.length)) };
}
