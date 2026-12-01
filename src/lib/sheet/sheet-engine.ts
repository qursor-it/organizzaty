/**
 * Calcolo del foglio: dal contenuto delle celle (sheet-model.ts) ai valori da
 * mostrare. Ricalcola tutto a ogni chiamata: con il limite di 500×26 celle è
 * più semplice e abbastanza veloce di un ricalcolo incrementale. Le formule
 * parsate restano in cache per testo, quindi il costo vero è la valutazione.
 *
 * La valutazione è ricorsiva con memoria: una cella si calcola la prima
 * volta che serve. Una cella che, calcolandosi, torna a chiedere se stessa
 * è un riferimento circolare e vale #CICLO!.
 */
import { cellKey, type SheetSnapshot } from "./sheet-model";
import { parseFormula, FormulaSyntaxError, type CellRef, type FormulaNode } from "./sheet-formula";
import { callSheetFunction, type SheetArg } from "./sheet-functions";
import {
  formatValue,
  isFormulaInput,
  isSheetError,
  parseInput,
  parseNumber,
  sheetError,
  type SheetValue,
} from "./sheet-values";

const PARSE_CACHE_MAX = 5000;
const parseCache = new Map<string, FormulaNode>();

function parseCached(formula: string): FormulaNode {
  const hit = parseCache.get(formula);
  if (hit) return hit;
  let node: FormulaNode;
  try {
    node = parseFormula(formula);
  } catch (error) {
    if (!(error instanceof FormulaSyntaxError)) throw error;
    node = { type: "err", code: "#VALORE!" };
  }
  if (parseCache.size >= PARSE_CACHE_MAX) parseCache.clear();
  parseCache.set(formula, node);
  return node;
}

/** Valori calcolati per chiave di cella; le celle vuote non ci sono. */
export type SheetValues = Map<string, SheetValue>;

class Evaluator {
  private readonly rowIndex: Map<string, number>;
  private readonly colIndex: Map<string, number>;
  private readonly values: SheetValues = new Map();
  private readonly visiting = new Set<string>();

  constructor(private readonly sheet: SheetSnapshot) {
    this.rowIndex = new Map(sheet.rows.map((id, i) => [id, i]));
    this.colIndex = new Map(sheet.cols.map((id, i) => [id, i]));
  }

  all(): SheetValues {
    for (const key of Object.keys(this.sheet.cells)) this.cell(key);
    return this.values;
  }

  private cell(key: string): SheetValue {
    if (this.values.has(key)) return this.values.get(key)!;
    if (this.visiting.has(key)) return sheetError("#CICLO!");
    const input = this.sheet.cells[key]?.input;
    if (input === undefined) return null;
    this.visiting.add(key);
    const value = isFormulaInput(input)
      ? this.scalar(this.node(parseCached(input)))
      : parseInput(input).value;
    this.visiting.delete(key);
    // Una formula in un ciclo vale #CICLO! per tutte le celle del ciclo, non
    // solo per quella da cui si è entrati.
    this.values.set(key, value);
    return value;
  }

  private exists(ref: CellRef): boolean {
    return this.rowIndex.has(ref.rowId) && this.colIndex.has(ref.colId);
  }

  private range(from: CellRef, to: CellRef): SheetValue[][] | SheetValue {
    if (!this.exists(from) || !this.exists(to)) return sheetError("#RIF!");
    const r1 = this.rowIndex.get(from.rowId)!;
    const r2 = this.rowIndex.get(to.rowId)!;
    const c1 = this.colIndex.get(from.colId)!;
    const c2 = this.colIndex.get(to.colId)!;
    const out: SheetValue[][] = [];
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) {
      const row: SheetValue[] = [];
      for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
        row.push(this.cell(cellKey(this.sheet.rows[r], this.sheet.cols[c])));
      }
      out.push(row);
    }
    return out;
  }

  /** Un intervallo usato dove serve un valore singolo è un errore, come in Excel senza intersezione. */
  private scalar(v: SheetArg): SheetValue {
    return Array.isArray(v) ? sheetError("#VALORE!") : v;
  }

  private node(n: FormulaNode): SheetArg {
    switch (n.type) {
      case "num":
      case "str":
      case "bool":
        return n.value;
      case "err":
        return sheetError(n.code);
      case "empty":
        return null;
      case "ref":
        return this.exists(n.ref) ? this.cell(cellKey(n.ref.rowId, n.ref.colId)) : sheetError("#RIF!");
      case "range":
        return this.range(n.from, n.to);
      case "unary": {
        const v = toNumber(this.scalar(this.node(n.arg)));
        if (isSheetError(v)) return v;
        return n.op === "-" ? -v : v;
      }
      case "percent": {
        const v = toNumber(this.scalar(this.node(n.arg)));
        return isSheetError(v) ? v : v / 100;
      }
      case "binary":
        return binary(n.op, this.scalar(this.node(n.left)), this.scalar(this.node(n.right)));
      case "call":
        return callSheetFunction(
          n.name,
          n.args.map((a) => this.node(a)),
        );
    }
  }
}

/** Coercizione numerica di Excel: vuoto = 0, VERO = 1, testo solo se è un numero. */
function toNumber(v: SheetValue): number | ReturnType<typeof sheetError> {
  if (v === null) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string") {
    const n = parseNumber(v);
    return n === null ? sheetError("#VALORE!") : n;
  }
  return v;
}

function toText(v: SheetValue): string {
  if (typeof v === "string") return v;
  return formatValue(v);
}

/** Rango del tipo nei confronti, come in Excel: numeri < testo < booleani. */
function typeRank(v: number | string | boolean): number {
  return typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2;
}

function compare(a: SheetValue, b: SheetValue): number {
  // Una cella vuota vale 0 contro un numero, "" contro un testo, FALSO contro un booleano.
  const fill = (x: SheetValue, other: SheetValue) =>
    x !== null ? x : typeof other === "string" ? "" : typeof other === "boolean" ? false : 0;
  const l = fill(a, b) as number | string | boolean;
  const r = fill(b, a) as number | string | boolean;
  const rank = typeRank(l) - typeRank(r);
  if (rank !== 0) return rank;
  if (typeof l === "string") {
    return l.localeCompare(r as string, "it", { sensitivity: "base" });
  }
  return l === r ? 0 : l < r ? -1 : 1;
}

function binary(op: string, a: SheetValue, b: SheetValue): SheetValue {
  if (isSheetError(a)) return a;
  if (isSheetError(b)) return b;
  if (op === "&") return toText(a) + toText(b);
  switch (op) {
    case "=":
      return compare(a, b) === 0;
    case "<>":
      return compare(a, b) !== 0;
    case "<":
      return compare(a, b) < 0;
    case ">":
      return compare(a, b) > 0;
    case "<=":
      return compare(a, b) <= 0;
    case ">=":
      return compare(a, b) >= 0;
  }
  const x = toNumber(a);
  if (isSheetError(x)) return x;
  const y = toNumber(b);
  if (isSheetError(y)) return y;
  let result: number;
  switch (op) {
    case "+":
      result = x + y;
      break;
    case "-":
      result = x - y;
      break;
    case "*":
      result = x * y;
      break;
    case "/":
      if (y === 0) return sheetError("#DIV/0!");
      result = x / y;
      break;
    case "^":
      result = Math.pow(x, y);
      break;
    default:
      return sheetError("#VALORE!");
  }
  return Number.isFinite(result) ? result : sheetError("#NUM!");
}

/** Calcola tutte le celle non vuote del foglio. */
export function evaluateSheet(sheet: SheetSnapshot): SheetValues {
  return new Evaluator(sheet).all();
}
