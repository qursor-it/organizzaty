/**
 * Funzioni disponibili nelle formule del foglio. Le implementazioni sono di
 * @formulajs/formulajs (MIT, compatibili con Excel); qui c'è solo la scelta di
 * quali esporre, i nomi dell'Excel italiano e la traduzione dei valori fra il
 * nostro formato (sheet-values.ts) e il loro.
 *
 * L'elenco è volutamente corto: le funzioni che servono in tabelle semplici.
 * Aggiungerne una = una riga in SHEET_FUNCTIONS.
 */
import * as formulajs from "@formulajs/formulajs";
import { dateToSerial, isSheetError, sheetError, type SheetErrorCode, type SheetValue } from "./sheet-values";

/** Argomento di funzione: un valore singolo o un intervallo (righe × colonne). */
export type SheetArg = SheetValue | SheetValue[][];

export interface SheetFunctionDef {
  /** Nome italiano (quello che si mostra nei suggerimenti). */
  it: string;
  /** Nome inglese, accettato anche lui nelle formule. */
  en: string;
  /** Sintassi breve, per l'aiuto nella UI. */
  syntax: string;
  description: string;
}

/** Ordine = ordine dei suggerimenti nella UI. */
export const SHEET_FUNCTIONS: readonly SheetFunctionDef[] = [
  { it: "SOMMA", en: "SUM", syntax: "SOMMA(num1; num2; ...)", description: "Somma i valori" },
  { it: "MEDIA", en: "AVERAGE", syntax: "MEDIA(num1; num2; ...)", description: "Media aritmetica" },
  { it: "MIN", en: "MIN", syntax: "MIN(num1; num2; ...)", description: "Valore minimo" },
  { it: "MAX", en: "MAX", syntax: "MAX(num1; num2; ...)", description: "Valore massimo" },
  { it: "CONTA.NUMERI", en: "COUNT", syntax: "CONTA.NUMERI(val1; ...)", description: "Conta le celle con numeri" },
  { it: "CONTA.VALORI", en: "COUNTA", syntax: "CONTA.VALORI(val1; ...)", description: "Conta le celle non vuote" },
  { it: "CONTA.VUOTE", en: "COUNTBLANK", syntax: "CONTA.VUOTE(intervallo)", description: "Conta le celle vuote" },
  { it: "CONTA.SE", en: "COUNTIF", syntax: "CONTA.SE(intervallo; criterio)", description: "Conta le celle che soddisfano un criterio" },
  { it: "CONTA.PIÙ.SE", en: "COUNTIFS", syntax: "CONTA.PIÙ.SE(int1; crit1; ...)", description: "Conta con più criteri" },
  { it: "SOMMA.SE", en: "SUMIF", syntax: "SOMMA.SE(intervallo; criterio; [int_somma])", description: "Somma le celle che soddisfano un criterio" },
  { it: "SOMMA.PIÙ.SE", en: "SUMIFS", syntax: "SOMMA.PIÙ.SE(int_somma; int1; crit1; ...)", description: "Somma con più criteri" },
  { it: "MEDIA.SE", en: "AVERAGEIF", syntax: "MEDIA.SE(intervallo; criterio; [int_media])", description: "Media delle celle che soddisfano un criterio" },
  { it: "MEDIANA", en: "MEDIAN", syntax: "MEDIANA(num1; ...)", description: "Valore mediano" },
  { it: "PRODOTTO", en: "PRODUCT", syntax: "PRODOTTO(num1; ...)", description: "Moltiplica i valori" },
  { it: "MATR.SOMMA.PRODOTTO", en: "SUMPRODUCT", syntax: "MATR.SOMMA.PRODOTTO(int1; int2; ...)", description: "Somma dei prodotti riga per riga" },
  { it: "SE", en: "IF", syntax: "SE(test; se_vero; [se_falso])", description: "Sceglie un valore in base a una condizione" },
  { it: "SE.ERRORE", en: "IFERROR", syntax: "SE.ERRORE(valore; se_errore)", description: "Sostituisce un errore con un valore" },
  { it: "E", en: "AND", syntax: "E(cond1; cond2; ...)", description: "VERO se tutte le condizioni sono vere" },
  { it: "O", en: "OR", syntax: "O(cond1; cond2; ...)", description: "VERO se almeno una condizione è vera" },
  { it: "NON", en: "NOT", syntax: "NON(cond)", description: "Inverte una condizione" },
  { it: "ARROTONDA", en: "ROUND", syntax: "ARROTONDA(num; cifre)", description: "Arrotonda al numero di cifre" },
  { it: "ARROTONDA.PER.ECC", en: "ROUNDUP", syntax: "ARROTONDA.PER.ECC(num; cifre)", description: "Arrotonda per eccesso" },
  { it: "ARROTONDA.PER.DIF", en: "ROUNDDOWN", syntax: "ARROTONDA.PER.DIF(num; cifre)", description: "Arrotonda per difetto" },
  { it: "TRONCA", en: "TRUNC", syntax: "TRONCA(num; [cifre])", description: "Tronca i decimali" },
  { it: "INT", en: "INT", syntax: "INT(num)", description: "Parte intera (per difetto)" },
  { it: "ASS", en: "ABS", syntax: "ASS(num)", description: "Valore assoluto" },
  { it: "RADQ", en: "SQRT", syntax: "RADQ(num)", description: "Radice quadrata" },
  { it: "POTENZA", en: "POWER", syntax: "POTENZA(num; esponente)", description: "Elevamento a potenza" },
  { it: "RESTO", en: "MOD", syntax: "RESTO(num; divisore)", description: "Resto della divisione" },
  { it: "CONCATENA", en: "CONCATENATE", syntax: "CONCATENA(testo1; testo2; ...)", description: "Unisce più testi" },
  { it: "MAIUSC", en: "UPPER", syntax: "MAIUSC(testo)", description: "Testo in maiuscolo" },
  { it: "MINUSC", en: "LOWER", syntax: "MINUSC(testo)", description: "Testo in minuscolo" },
  { it: "LUNGHEZZA", en: "LEN", syntax: "LUNGHEZZA(testo)", description: "Numero di caratteri" },
  { it: "SINISTRA", en: "LEFT", syntax: "SINISTRA(testo; [num])", description: "Primi caratteri a sinistra" },
  { it: "DESTRA", en: "RIGHT", syntax: "DESTRA(testo; [num])", description: "Ultimi caratteri a destra" },
  { it: "STRINGA.ESTRAI", en: "MID", syntax: "STRINGA.ESTRAI(testo; inizio; num)", description: "Caratteri dal mezzo del testo" },
  { it: "ANNULLA.SPAZI", en: "TRIM", syntax: "ANNULLA.SPAZI(testo)", description: "Toglie gli spazi in più" },
  { it: "OGGI", en: "TODAY", syntax: "OGGI()", description: "Data di oggi" },
  { it: "ADESSO", en: "NOW", syntax: "ADESSO()", description: "Data e ora attuali" },
  { it: "DATA", en: "DATE", syntax: "DATA(anno; mese; giorno)", description: "Crea una data" },
  { it: "ANNO", en: "YEAR", syntax: "ANNO(data)", description: "Anno di una data" },
  { it: "MESE", en: "MONTH", syntax: "MESE(data)", description: "Mese di una data" },
  { it: "GIORNO", en: "DAY", syntax: "GIORNO(data)", description: "Giorno di una data" },
  { it: "GIORNI", en: "DAYS", syntax: "GIORNI(data_fine; data_inizio)", description: "Giorni fra due date" },
  { it: "CERCA.VERT", en: "VLOOKUP", syntax: "CERCA.VERT(valore; tabella; colonna; [approssimato])", description: "Cerca un valore nella prima colonna di una tabella" },
];

type Impl = (...args: unknown[]) => unknown;
type NativeImpl = (args: SheetArg[]) => SheetValue;

/**
 * Funzioni scritte qui invece che prese da formulajs. SE.ERRORE: formulajs
 * riconosce un errore solo se è una delle SUE istanze (confronto per
 * identità), quindi non vedrebbe i nostri e lascerebbe passare l'errore.
 */
const NATIVE: Partial<Record<string, NativeImpl>> = {
  IFERROR: ([value, fallback]) => {
    const v = Array.isArray(value) ? sheetError("#VALORE!") : (value ?? null);
    if (!isSheetError(v)) return v;
    return Array.isArray(fallback) ? sheetError("#VALORE!") : (fallback ?? null);
  },
};

const BY_NAME = new Map<string, Impl | NativeImpl>();
const NATIVE_NAMES = new Set<string>();
for (const def of SHEET_FUNCTIONS) {
  const native = NATIVE[def.en];
  const impl = native ?? (formulajs as unknown as Record<string, Impl>)[def.en];
  if (typeof impl !== "function") throw new Error(`formulajs non espone ${def.en}`);
  BY_NAME.set(def.it, impl);
  BY_NAME.set(def.en, impl);
  if (native) {
    NATIVE_NAMES.add(def.it);
    NATIVE_NAMES.add(def.en);
  }
}

/** Nomi accettati (italiani e inglesi), per riconoscere una funzione nota. */
export function isKnownFunction(name: string): boolean {
  return BY_NAME.has(name.toUpperCase());
}

// formulajs usa i codici inglesi; noi quelli italiani.
const FROM_FORMULAJS: Record<string, SheetErrorCode> = {
  "#DIV/0!": "#DIV/0!",
  "#VALUE!": "#VALORE!",
  "#REF!": "#RIF!",
  "#NAME?": "#NOME?",
  "#NUM!": "#NUM!",
  "#N/A": "#N/D",
  "#NULL!": "#NULLO!",
  "#ERROR!": "#VALORE!",
  "#DATA!": "#VALORE!",
  "#GETTING_DATA": "#VALORE!",
};
const TO_FORMULAJS: Record<SheetErrorCode, string> = {
  "#DIV/0!": "#DIV/0!",
  "#VALORE!": "#VALUE!",
  "#RIF!": "#REF!",
  "#NOME?": "#NAME?",
  "#NUM!": "#NUM!",
  "#N/D": "#N/A",
  "#NULLO!": "#NULL!",
  "#CICLO!": "#VALUE!",
};

function toFormulajs(value: SheetValue): unknown {
  if (isSheetError(value)) return new Error(TO_FORMULAJS[value.error]);
  return value;
}

function fromFormulajs(result: unknown): SheetValue {
  if (result instanceof Error) return sheetError(FROM_FORMULAJS[result.message] ?? "#VALORE!");
  if (result instanceof Date) {
    if (Number.isNaN(result.getTime())) return sheetError("#VALORE!");
    // Componenti locali: OGGI() e DATA() di formulajs danno la mezzanotte locale.
    const ms =
      result.getHours() * 3_600_000 +
      result.getMinutes() * 60_000 +
      result.getSeconds() * 1000 +
      result.getMilliseconds();
    return dateToSerial(result.getFullYear(), result.getMonth() + 1, result.getDate()) + ms / 86_400_000;
  }
  if (typeof result === "number") return Number.isFinite(result) ? result : sheetError("#NUM!");
  if (typeof result === "string" || typeof result === "boolean") return result;
  if (result === null || result === undefined) return null;
  if (Array.isArray(result)) return fromFormulajs(result.flat(Infinity)[0]);
  return sheetError("#VALORE!");
}

/**
 * Chiama una funzione per nome. Nome sconosciuto → #NOME?; un'eccezione
 * della libreria non deve mai far saltare il calcolo del foglio → #VALORE!.
 */
export function callSheetFunction(name: string, args: SheetArg[]): SheetValue {
  const upper = name.toUpperCase();
  const impl = BY_NAME.get(upper);
  if (!impl) return sheetError("#NOME?");
  if (NATIVE_NAMES.has(upper)) return (impl as NativeImpl)(args);
  const converted = args.map((arg) =>
    Array.isArray(arg) ? arg.map((row) => row.map(toFormulajs)) : toFormulajs(arg),
  );
  try {
    return fromFormulajs((impl as Impl)(...converted));
  } catch {
    return sheetError("#VALORE!");
  }
}
