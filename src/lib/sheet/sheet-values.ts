/**
 * Valori delle celle: cosa diventa ciò che l'utente scrive (numeri
 * all'italiana, percentuali, euro, date) e come si mostra un valore calcolato
 * nei formati predefiniti. Framework-free, come sheet-model.ts.
 */
import type { SheetNumberFormat } from "./sheet-model";

/** Codici di errore, con i nomi dell'Excel italiano. */
export type SheetErrorCode =
  | "#DIV/0!"
  | "#VALORE!"
  | "#RIF!"
  | "#NOME?"
  | "#NUM!"
  | "#N/D"
  | "#NULLO!"
  | "#CICLO!";

export interface SheetError {
  error: SheetErrorCode;
}

/** Valore di una cella dopo il calcolo. `null` = cella vuota. */
export type SheetValue = number | string | boolean | null | SheetError;

export function sheetError(code: SheetErrorCode): SheetError {
  return { error: code };
}

export function isSheetError(v: unknown): v is SheetError {
  return typeof v === "object" && v !== null && "error" in v;
}

/** Suggerimento di formato che accompagna un numero scritto come %, € o data. */
export type InputFormatHint = "percent" | "eur" | "date";

export interface ParsedInput {
  value: SheetValue;
  hint?: InputFormatHint;
}

const MS_PER_DAY = 86_400_000;
/** Giorno zero dei numeri seriali di Excel (con il suo storico 1900 bisestile). */
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

/** Data (UTC) → numero seriale di Excel. */
export function dateToSerial(year: number, month: number, day: number): number {
  return (Date.UTC(year, month - 1, day) - EXCEL_EPOCH) / MS_PER_DAY;
}

/** Numero seriale → data UTC (la parte frazionaria è l'ora). */
export function serialToDate(serial: number): Date {
  return new Date(EXCEL_EPOCH + serial * MS_PER_DAY);
}

// 1.234.567,89 · 1234,5 · 12
const IT_NUMBER_RE = /^[+-]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/;
// 1234.5 (punto decimale) — solo se il punto non è un separatore di migliaia
const DOT_DECIMAL_RE = /^[+-]?\d*\.\d+$/;
const DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/;

/** Numero scritto all'italiana (o con il punto decimale); null se non è un numero. */
export function parseNumber(text: string): number | null {
  const t = text.trim();
  if (IT_NUMBER_RE.test(t)) return Number(t.replace(/\./g, "").replace(",", "."));
  if (DOT_DECIMAL_RE.test(t) && !/^[+-]?\d{1,3}\.\d{3}$/.test(t)) return Number(t);
  return null;
}

function parseDate(text: string): number | null {
  const m = DATE_RE.exec(text);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  let year = Number(m[3]);
  if (m[3].length === 2) year += year < 50 ? 2000 : 1900;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return dateToSerial(year, month, day);
}

/**
 * Interpreta il testo di una cella che NON è una formula. Un apostrofo
 * iniziale forza il testo, come in Excel ("'0012" resta "0012").
 */
export function parseInput(raw: string): ParsedInput {
  if (raw === "") return { value: null };
  if (raw.startsWith("'")) return { value: raw.slice(1) };
  const text = raw.trim();
  const upper = text.toUpperCase();
  if (upper === "VERO" || upper === "TRUE") return { value: true };
  if (upper === "FALSO" || upper === "FALSE") return { value: false };

  const n = parseNumber(text);
  if (n !== null) return { value: n };

  if (text.endsWith("%")) {
    const p = parseNumber(text.slice(0, -1));
    if (p !== null) return { value: p / 100, hint: "percent" };
  }
  const euro = /^€\s*(.+)$/.exec(text) ?? /^(.+?)\s*€$/.exec(text);
  if (euro) {
    const e = parseNumber(euro[1]);
    if (e !== null) return { value: e, hint: "eur" };
  }
  const date = parseDate(text);
  if (date !== null) return { value: date, hint: "date" };

  return { value: raw };
}

/** Una cella con questo input contiene una formula. */
export function isFormulaInput(input: string | undefined): input is string {
  return typeof input === "string" && input.length > 1 && input.startsWith("=");
}

const generalFmt = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 10, useGrouping: false });
// useGrouping "always": in it-IT il default non separa le migliaia sotto 10.000 (1234).
const integerFmt = new Intl.NumberFormat("it-IT", {
  maximumFractionDigits: 0,
  useGrouping: "always",
} as Intl.NumberFormatOptions);
const decimal2Fmt = new Intl.NumberFormat("it-IT", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: "always",
} as Intl.NumberFormatOptions);
const eurFmt = new Intl.NumberFormat("it-IT", {
  style: "currency",
  currency: "EUR",
  useGrouping: "always",
} as Intl.NumberFormatOptions);
const percentFmt = new Intl.NumberFormat("it-IT", { style: "percent", maximumFractionDigits: 2 });

function formatDate(serial: number): string {
  const d = serialToDate(serial);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

/** Testo da mostrare nella cella per un valore calcolato. */
export function formatValue(value: SheetValue, format: SheetNumberFormat = "general"): string {
  if (value === null) return "";
  if (isSheetError(value)) return value.error;
  if (typeof value === "boolean") return value ? "VERO" : "FALSO";
  if (typeof value === "string") return value;
  if (!Number.isFinite(value)) return "#NUM!";
  switch (format) {
    case "integer":
      return integerFmt.format(value);
    case "decimal2":
      return decimal2Fmt.format(value);
    case "eur":
      return eurFmt.format(value);
    case "percent":
      return percentFmt.format(value);
    case "date":
      return formatDate(value);
    default:
      // Niente "-0" dopo un arrotondamento.
      return generalFmt.format(value === 0 ? 0 : value);
  }
}
