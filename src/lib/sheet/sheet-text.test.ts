import { describe, expect, it } from "vitest";
import { sheetToMarkdown, sheetToPlainText } from "./sheet-text";
import type { SheetSnapshot } from "./sheet-model";

const SHEET: SheetSnapshot = {
  v: 1,
  rows: ["r1", "r2", "r3", "r4"],
  cols: ["a", "b", "c", "d"],
  cells: {
    "r1:a": { input: "Voce" },
    "r1:b": { input: "Importo" },
    "r2:a": { input: "Pipe | e\na capo" },
    "r2:b": { input: "1200", style: { format: "eur" } },
    "r3:b": { input: "={r2!b}/2" },
  },
  colWidths: {},
};

describe("sheetToMarkdown", () => {
  it("tabella dell'area usata con lettere di colonna, numeri di riga e valori formattati", () => {
    expect(sheetToMarkdown(SHEET).replace(/ /g, " ")).toBe(
      [
        "|  | A | B |",
        "| --- | --- | --- |",
        "| 1 | Voce | Importo |",
        "| 2 | Pipe \\| e a capo | 1.200,00 € |",
        "| 3 |  | 600 |",
      ].join("\n"),
    );
  });

  it("foglio vuoto → stringa vuota", () => {
    expect(sheetToMarkdown({ ...SHEET, cells: {} })).toBe("");
  });
});

describe("sheetToPlainText", () => {
  it("solo i valori, una riga per riga, senza righe vuote", () => {
    expect(sheetToPlainText(SHEET).replace(/ /g, " ")).toBe(
      "Voce Importo\nPipe | e\na capo 1.200,00 €\n600",
    );
  });
});
