/**
 * Formule del foglio: tokenizer, conversione fra la forma che vede l'utente
 * (riferimenti A1) e quella salvata (riferimenti per id), e parser in AST.
 *
 * Forma salvata: `{riga!colonna}` con gli id stabili di sheet-model.ts e un
 * `$` davanti alla parte assoluta, es. `=SOMMA({$k3j9a0bc!q1w2e3r4}:{...})`.
 * Inserire o eliminare righe non tocca le formule; un riferimento a una riga
 * o colonna eliminata si mostra e si calcola come #RIF!.
 *
 * Sintassi dell'Excel italiano: `;` separa gli argomenti, la virgola è il
 * separatore decimale (accettato anche il punto), VERO/FALSO. Le funzioni si
 * possono scrivere in italiano o in inglese (vedi sheet-functions.ts).
 */
import { columnIndex, columnLabel } from "./sheet-model";
import type { SheetErrorCode } from "./sheet-values";

type TokenType =
  | "num"
  | "str"
  | "ref" // riferimento A1 (forma utente)
  | "iref" // riferimento per id (forma salvata)
  | "name" // nome di funzione o identificativo
  | "err" // letterale di errore (#RIF!)
  | "op"
  | "lparen"
  | "rparen"
  | "sep"
  | "colon";

interface Token {
  type: TokenType;
  text: string;
  start: number;
  end: number;
  /** num: valore. */
  num?: number;
  /** ref/iref: parti del riferimento. */
  rowAbs?: boolean;
  colAbs?: boolean;
  /** ref: indici 0-based; iref: id. */
  row?: number;
  col?: number;
  rowId?: string;
  colId?: string;
}

const A1_RE = /^(\$?)([A-Z]{1,3})(\$?)([0-9]+)$/;
const IREF_RE = /^\{(\$?)([a-z0-9]+)!(\$?)([a-z0-9]+)\}/;
const OPS = ["<>", "<=", ">=", "+", "-", "*", "/", "^", "&", "=", "<", ">", "%"];

export class FormulaSyntaxError extends Error {}

/** Tokenizza il testo dopo l'`=` iniziale. Lancia FormulaSyntaxError. */
function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const start = i;
    if (ch === '"') {
      let value = "";
      i++;
      for (;;) {
        if (i >= src.length) throw new FormulaSyntaxError("Testo senza virgolette di chiusura");
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            value += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        value += src[i++];
      }
      tokens.push({ type: "str", text: value, start, end: i });
      continue;
    }
    if (ch === "{") {
      const m = IREF_RE.exec(src.slice(i));
      if (!m) throw new FormulaSyntaxError("Riferimento non valido");
      i += m[0].length;
      tokens.push({
        type: "iref",
        text: m[0],
        start,
        end: i,
        rowAbs: m[1] === "$",
        rowId: m[2],
        colAbs: m[3] === "$",
        colId: m[4],
      });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const m = /^[0-9]*(?:[.,][0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(src.slice(i))!;
      i += m[0].length;
      tokens.push({ type: "num", text: m[0], start, end: i, num: Number(m[0].replace(",", ".")) });
      continue;
    }
    if (ch === "#") {
      const m = /^#(RIF!|REF!)/i.exec(src.slice(i));
      if (!m) throw new FormulaSyntaxError("Simbolo # non valido");
      i += m[0].length;
      tokens.push({ type: "err", text: "#RIF!", start, end: i });
      continue;
    }
    if (/[A-Za-z_$À-ÿ]/.test(ch)) {
      const m = /^[A-Za-z0-9_.$À-ÿ]+/.exec(src.slice(i))!;
      i += m[0].length;
      const word = m[0].toUpperCase();
      const ref = A1_RE.exec(word);
      const nextNonSpace = /^\s*(.)/.exec(src.slice(i))?.[1];
      if (ref && nextNonSpace !== "(") {
        tokens.push({
          type: "ref",
          text: m[0],
          start,
          end: i,
          colAbs: ref[1] === "$",
          col: columnIndex(ref[2]),
          rowAbs: ref[3] === "$",
          row: Number(ref[4]) - 1,
        });
      } else {
        if (word.includes("$")) throw new FormulaSyntaxError("Simbolo $ non valido");
        tokens.push({ type: "name", text: word, start, end: i });
      }
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "lparen", text: ch, start, end: ++i });
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen", text: ch, start, end: ++i });
      continue;
    }
    if (ch === ";") {
      tokens.push({ type: "sep", text: ch, start, end: ++i });
      continue;
    }
    if (ch === ":") {
      tokens.push({ type: "colon", text: ch, start, end: ++i });
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) {
      i += op.length;
      tokens.push({ type: "op", text: op, start, end: i });
      continue;
    }
    throw new FormulaSyntaxError(`Carattere non valido: ${ch}`);
  }
  return tokens;
}

/** Righe e colonne correnti del foglio, nell'ordine in cui si vedono. */
export interface SheetAxes {
  rows: readonly string[];
  cols: readonly string[];
}

/** Ricompone il testo sostituendo alcuni token, lasciando intatto il resto (spazi compresi). */
function rewrite(
  formula: string,
  replace: (token: Token) => string | null,
): string {
  const body = formula.slice(1);
  let tokens: Token[];
  try {
    tokens = tokenize(body);
  } catch {
    return formula; // testo non tokenizzabile: resta com'è, il calcolo darà errore
  }
  let out = "";
  let last = 0;
  for (const t of tokens) {
    const next = replace(t);
    if (next === null) continue;
    out += body.slice(last, t.start) + next;
    last = t.end;
  }
  return `=${out}${body.slice(last)}`;
}

/**
 * Forma utente → forma salvata: i riferimenti A1 diventano riferimenti per
 * id. Un riferimento fuori dal foglio diventa #RIF!. Nomi di funzione in
 * maiuscolo, come in Excel.
 */
export function formulaToStored(formula: string, axes: SheetAxes): string {
  return rewrite(formula, (t) => {
    if (t.type === "name") return t.text;
    if (t.type !== "ref") return null;
    const rowId = axes.rows[t.row!];
    const colId = axes.cols[t.col!];
    if (rowId === undefined || colId === undefined) return "#RIF!";
    return `{${t.rowAbs ? "$" : ""}${rowId}!${t.colAbs ? "$" : ""}${colId}}`;
  });
}

/** Forma salvata → forma utente (A1); riga o colonna sparite → #RIF!. */
export function formulaToDisplay(formula: string, axes: SheetAxes): string {
  const rowIndex = new Map(axes.rows.map((id, i) => [id, i]));
  const colIndex = new Map(axes.cols.map((id, i) => [id, i]));
  return rewrite(formula, (t) => {
    if (t.type !== "iref") return null;
    const r = rowIndex.get(t.rowId!);
    const c = colIndex.get(t.colId!);
    if (r === undefined || c === undefined) return "#RIF!";
    return `${t.colAbs ? "$" : ""}${columnLabel(c)}${t.rowAbs ? "$" : ""}${r + 1}`;
  });
}

/**
 * Sposta i riferimenti relativi di una formula in forma utente, come quando
 * si copia una cella in un'altra (le parti con `$` restano ferme). Un
 * riferimento che finirebbe fuori dal foglio diventa #RIF!.
 */
export function offsetDisplayFormula(
  formula: string,
  dRow: number,
  dCol: number,
  axes: SheetAxes,
): string {
  return rewrite(formula, (t) => {
    if (t.type !== "ref") return null;
    const row = t.rowAbs ? t.row! : t.row! + dRow;
    const col = t.colAbs ? t.col! : t.col! + dCol;
    if (row < 0 || col < 0 || row >= axes.rows.length || col >= axes.cols.length) return "#RIF!";
    return `${t.colAbs ? "$" : ""}${columnLabel(col)}${t.rowAbs ? "$" : ""}${row + 1}`;
  });
}

/** Area (0-based, estremi inclusi) di un riferimento a cella o intervallo. */
export interface FormulaReference {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/**
 * Riferimenti di una formula in forma utente (A1), nell'ordine in cui
 * compaiono: celle singole e intervalli `A1:B5`. Servono a evidenziarli nella
 * griglia mentre si scrive, quindi la formula può essere ancora incompleta
 * ("=SOMMA(B2:"); un testo non tokenizzabile (virgolette aperte) non ne ha.
 */
export function formulaReferences(formula: string): FormulaReference[] {
  if (!formula.startsWith("=")) return [];
  let tokens: Token[];
  try {
    tokens = tokenize(formula.slice(1));
  } catch {
    return [];
  }
  const refs: FormulaReference[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const from = tokens[i];
    if (from.type !== "ref") continue;
    const to = tokens[i + 1]?.type === "colon" && tokens[i + 2]?.type === "ref" ? tokens[i + 2] : from;
    if (to !== from) i += 2;
    refs.push({
      top: Math.min(from.row!, to.row!),
      bottom: Math.max(from.row!, to.row!),
      left: Math.min(from.col!, to.col!),
      right: Math.max(from.col!, to.col!),
    });
  }
  return refs;
}

// ── Parser ──────────────────────────────────────────────────────────────────

export interface CellRef {
  rowId: string;
  colId: string;
}

export type FormulaNode =
  | { type: "num"; value: number }
  | { type: "str"; value: string }
  | { type: "bool"; value: boolean }
  | { type: "err"; code: SheetErrorCode }
  | { type: "empty" }
  | { type: "ref"; ref: CellRef }
  | { type: "range"; from: CellRef; to: CellRef }
  | { type: "unary"; op: "-" | "+"; arg: FormulaNode }
  | { type: "percent"; arg: FormulaNode }
  | { type: "binary"; op: string; left: FormulaNode; right: FormulaNode }
  | { type: "call"; name: string; args: FormulaNode[] };

const COMPARISON = new Set(["=", "<>", "<", ">", "<=", ">="]);

class Parser {
  private pos = 0;
  constructor(private readonly tokens: Token[]) {}

  parse(): FormulaNode {
    if (this.tokens.length === 0) throw new FormulaSyntaxError("Formula vuota");
    const node = this.comparison();
    if (this.pos < this.tokens.length) throw new FormulaSyntaxError("Simbolo inatteso");
    return node;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private isOp(...ops: string[]): boolean {
    const t = this.peek();
    return t?.type === "op" && ops.includes(t.text);
  }

  private comparison(): FormulaNode {
    let left = this.concat();
    while (this.peek()?.type === "op" && COMPARISON.has(this.peek()!.text)) {
      const op = this.tokens[this.pos++].text;
      left = { type: "binary", op, left, right: this.concat() };
    }
    return left;
  }

  private concat(): FormulaNode {
    let left = this.additive();
    while (this.isOp("&")) {
      this.pos++;
      left = { type: "binary", op: "&", left, right: this.additive() };
    }
    return left;
  }

  private additive(): FormulaNode {
    let left = this.term();
    while (this.isOp("+", "-")) {
      const op = this.tokens[this.pos++].text;
      left = { type: "binary", op, left, right: this.term() };
    }
    return left;
  }

  private term(): FormulaNode {
    let left = this.power();
    while (this.isOp("*", "/")) {
      const op = this.tokens[this.pos++].text;
      left = { type: "binary", op, left, right: this.power() };
    }
    return left;
  }

  private power(): FormulaNode {
    let left = this.unary();
    while (this.isOp("^")) {
      this.pos++;
      left = { type: "binary", op: "^", left, right: this.unary() };
    }
    return left;
  }

  // Come in Excel il segno lega più di ^: -2^2 = 4.
  private unary(): FormulaNode {
    if (this.isOp("-", "+")) {
      const op = this.tokens[this.pos++].text as "-" | "+";
      return { type: "unary", op, arg: this.unary() };
    }
    let node = this.primary();
    while (this.isOp("%")) {
      this.pos++;
      node = { type: "percent", arg: node };
    }
    return node;
  }

  private cellRef(t: Token): CellRef | null {
    if (t.type === "iref") return { rowId: t.rowId!, colId: t.colId! };
    return null;
  }

  private primary(): FormulaNode {
    const t = this.tokens[this.pos++];
    if (!t) throw new FormulaSyntaxError("Formula incompleta");
    switch (t.type) {
      case "num":
        return { type: "num", value: t.num! };
      case "str":
        return { type: "str", value: t.text };
      case "err":
        return { type: "err", code: "#RIF!" };
      case "ref":
        // Riferimento A1 rimasto nella forma salvata: non dovrebbe succedere
        // (formulaToStored li converte tutti), quindi è un riferimento rotto.
        return { type: "err", code: "#RIF!" };
      case "iref": {
        const from = this.cellRef(t)!;
        if (this.peek()?.type !== "colon") return { type: "ref", ref: from };
        this.pos++;
        const end = this.tokens[this.pos++];
        if (end?.type === "err" || end?.type === "ref") return { type: "err", code: "#RIF!" };
        const to = end ? this.cellRef(end) : null;
        if (!to) throw new FormulaSyntaxError("Intervallo non valido");
        return { type: "range", from, to };
      }
      case "name": {
        if (this.peek()?.type === "lparen") return this.call(t.text);
        if (t.text === "VERO" || t.text === "TRUE") return { type: "bool", value: true };
        if (t.text === "FALSO" || t.text === "FALSE") return { type: "bool", value: false };
        return { type: "err", code: "#NOME?" };
      }
      case "lparen": {
        const inner = this.comparison();
        if (this.tokens[this.pos++]?.type !== "rparen") {
          throw new FormulaSyntaxError("Parentesi non chiusa");
        }
        return inner;
      }
      default:
        throw new FormulaSyntaxError("Simbolo inatteso");
    }
  }

  private call(name: string): FormulaNode {
    this.pos++; // "("
    const args: FormulaNode[] = [];
    if (this.peek()?.type === "rparen") {
      this.pos++;
      return { type: "call", name, args };
    }
    for (;;) {
      const t = this.peek();
      // Argomento omesso, es. SE(A1;;0): vale come cella vuota.
      if (t?.type === "sep" || t?.type === "rparen") args.push({ type: "empty" });
      else args.push(this.comparison());
      const next = this.tokens[this.pos++];
      if (next?.type === "rparen") return { type: "call", name, args };
      if (next?.type !== "sep") throw new FormulaSyntaxError("Manca ; o )");
    }
  }
}

/**
 * Parsa una formula in forma salvata (con l'`=` iniziale). Lancia
 * FormulaSyntaxError se il testo non è una formula valida.
 */
export function parseFormula(formula: string): FormulaNode {
  return new Parser(tokenize(formula.slice(1))).parse();
}
