import { describe, expect, it } from "vitest";
import {
  acceptsReference,
  activeFunctionHint,
  commitInput,
  copyBounds,
  parseTsv,
  pasteSize,
  planPaste,
  toTsv,
} from "./sheet-ops";
import { evaluateSheet } from "@/lib/sheet/sheet-engine";
import type { SheetSnapshot } from "@/lib/sheet/sheet-model";

const SHEET: SheetSnapshot = {
  v: 1,
  rows: ["r1", "r2", "r3"],
  cols: ["a", "b", "c"],
  cells: {
    "r1:a": { input: "2" },
    "r1:b": { input: "3" },
    "r1:c": { input: "={r1!a}*{$r1!$b}", style: { bold: true } },
  },
  colWidths: {},
};

describe("TSV", () => {
  it("andata e ritorno con tabulazioni, a capo e virgolette nelle celle", () => {
    const grid = [
      ["a", 'virgolette "doppie"'],
      ["su due\nrighe", ""],
    ];
    expect(parseTsv(toTsv(grid))).toEqual(grid);
  });

  it("legge il testo copiato da Excel (\\r\\n e a capo finale)", () => {
    expect(parseTsv("Voce\tImporto\r\nAffitto\t1.200\r\n")).toEqual([
      ["Voce", "Importo"],
      ["Affitto", "1.200"],
    ]);
  });
});

describe("planPaste", () => {
  it("la copia interna incolla formule spostate (tranne le parti con $) e formattazione", () => {
    const clip = copyBounds(SHEET, evaluateSheet(SHEET), { top: 0, left: 2, bottom: 0, right: 2 });
    expect(clip.tsv).toBe("6");

    expect(planPaste(clip.tsv, { row: 1, col: 2 }, clip, SHEET)).toEqual([
      { row: 1, col: 2, input: "={r2!a}*{$r1!$b}", style: { bold: true } },
    ]);
  });

  it("il testo da fuori arriva come valori: un = iniziale resta testo, le celle vuote svuotano", () => {
    expect(planPaste("=1+1\t\n7", { row: 1, col: 1 }, null, SHEET)).toEqual([
      { row: 1, col: 1, input: "'=1+1" },
      { row: 1, col: 2, input: null },
      { row: 2, col: 1, input: "7" },
    ]);
  });

  it("scarta ciò che esce dal foglio e dice quanto spazio serve", () => {
    const text = "1\t2\t3\n4\t5\t6";
    expect(planPaste(text, { row: 2, col: 2 }, null, SHEET)).toEqual([{ row: 2, col: 2, input: "1" }]);
    expect(pasteSize(text, null)).toEqual({ rows: 2, cols: 3 });
  });
});

describe("commitInput", () => {
  it.each([
    ["", { input: null }],
    ["Affitto", { input: "Affitto" }],
    ["10%", { input: "10%", format: "percent" }],
    ["16/10/2026", { input: "16/10/2026", format: "date" }],
    ["=A1+C3", { input: "={r1!a}+{r3!c}" }],
  ])("%j", (text, expected) => {
    expect(commitInput(text, SHEET)).toEqual(expected);
  });
});

describe("aiuti alla scrittura delle formule", () => {
  it.each([
    ["=SOMMA(A1;", "SOMMA"],
    ["=SE(A1>0;ARROTONDA(B1", "ARROTONDA"],
    ["=SE(A1>0;ARROTONDA(B1;2);", "SE"],
    ['=SE(A1="(";', "SE"],
    ["=A1+2", null],
    ["testo(", null],
  ])("sintassi suggerita per %j: %s", (text, name) => {
    expect(activeFunctionHint(text)?.it ?? null).toBe(name);
  });

  it.each([
    ["=", true],
    ["=A1+", true],
    ["=SOMMA(", true],
    ["=SOMMA(A1;", true],
    ["=A1", false],
    ["testo+", false],
  ])("un clic su una cella in %j inserisce il riferimento: %s", (text, expected) => {
    expect(acceptsReference(text)).toBe(expected);
  });
});
