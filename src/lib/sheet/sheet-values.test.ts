import { describe, expect, it } from "vitest";
import { formatValue, parseInput, sheetError, type ParsedInput } from "./sheet-values";
import type { SheetNumberFormat } from "./sheet-model";

describe("parseInput", () => {
  it.each<[string, ParsedInput]>([
    ["", { value: null }],
    ["12", { value: 12 }],
    ["-3,5", { value: -3.5 }],
    ["1.234,56", { value: 1234.56 }],
    // Un solo punto seguito da tre cifre è il separatore delle migliaia.
    ["1.500", { value: 1500 }],
    ["1.5", { value: 1.5 }],
    ["10%", { value: 0.1, hint: "percent" }],
    ["€ 1.200", { value: 1200, hint: "eur" }],
    ["99,90 €", { value: 99.9, hint: "eur" }],
    ["16/10/2026", { value: 46311, hint: "date" }],
    ["1/2/26", { value: 46054, hint: "date" }],
    ["31/02/2026", { value: "31/02/2026" }],
    ["VERO", { value: true }],
    ["falso", { value: false }],
    ["'0012", { value: "0012" }],
    ["Affitto ufficio", { value: "Affitto ufficio" }],
  ])("%j", (raw, expected) => {
    expect(parseInput(raw)).toEqual(expected);
  });
});

describe("formatValue", () => {
  it.each<[unknown, SheetNumberFormat, string]>([
    [1234.5, "general", "1234,5"],
    [1234.5, "integer", "1.235"],
    [1234.5, "decimal2", "1.234,50"],
    [1234.5, "eur", "1.234,50 €"],
    [0.256, "percent", "25,6%"],
    [46311, "date", "16/10/2026"],
    // Il formato riguarda solo i numeri.
    ["testo", "eur", "testo"],
    [true, "general", "VERO"],
    [null, "eur", ""],
    [sheetError("#DIV/0!"), "decimal2", "#DIV/0!"],
  ])("%j come %s", (value, format, expected) => {
    // Intl usa lo spazio non separabile prima di €.
    expect(formatValue(value as never, format).replace(/ /g, " ")).toBe(expected);
  });
});
