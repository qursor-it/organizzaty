import { describe, expect, it } from "vitest";
import {
  SHEET_DEFAULT_COLS,
  SHEET_DEFAULT_ROWS,
  SHEET_MAX_COLS,
  columnIndex,
  columnLabel,
  normalizeSheet,
  parseSheetContent,
} from "./sheet-model";

describe("columnLabel / columnIndex", () => {
  it.each([
    [0, "A"],
    [25, "Z"],
    [26, "AA"],
    [27, "AB"],
  ])("%i ↔ %s", (index, label) => {
    expect(columnLabel(index)).toBe(label);
    expect(columnIndex(label)).toBe(index);
  });
});

describe("normalizeSheet", () => {
  it("tiene solo id validi e unici, celle e larghezze di righe/colonne esistenti, stili noti", () => {
    const sheet = normalizeSheet({
      v: 1,
      rows: ["r1", "r1", "R2!", "r3"],
      cols: ["c1", "c2"],
      cells: {
        "r1:c1": { input: "x", style: { bold: true, color: "#FF0000", font: "Comic", format: "general" } },
        "r3:c2": { style: { align: "diagonale" } }, // nessun campo valido: cella vuota
        "zz:c1": { input: "orfana" },
        "r1:c1:extra": { input: "chiave rotta" },
      },
      colWidths: { c1: 5000, c9: 100, c2: "largo" },
    });

    expect(sheet).toEqual({
      v: 1,
      rows: ["r1", "r3"],
      cols: ["c1", "c2"],
      cells: { "r1:c1": { input: "x", style: { bold: true, color: "#ff0000" } } },
      colWidths: { c1: 600 },
    });
  });

  it("rispetta il limite di colonne", () => {
    const cols = Array.from({ length: SHEET_MAX_COLS + 5 }, (_, i) => `c${i}`);
    expect(normalizeSheet({ rows: ["r1"], cols }).cols).toHaveLength(SHEET_MAX_COLS);
  });
});

describe("parseSheetContent", () => {
  it.each([null, "", "non json", "[]", '{"rows":[],"cols":["c1"]}'])(
    "%j diventa un foglio vuoto della dimensione di default",
    (content) => {
      const sheet = parseSheetContent(content);
      expect(sheet.rows).toHaveLength(SHEET_DEFAULT_ROWS);
      expect(sheet.cols).toHaveLength(SHEET_DEFAULT_COLS);
      expect(sheet.cells).toEqual({});
    },
  );
});
