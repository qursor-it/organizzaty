/**
 * Il foglio come testo: tabella markdown con i valori calcolati e
 * formattati, limitata all'area usata. È ciò che leggono l'agente
 * (leggi_nota), le anteprime e la ricerca: Note.content è JSON con id
 * interni, non adatto a nessuno dei tre.
 */
import { evaluateSheet } from "./sheet-engine";
import { cellKey, columnLabel, type SheetSnapshot } from "./sheet-model";
import { formatValue } from "./sheet-values";

/** Ultima riga e colonna (0-based) con qualcosa scritto; -1 se il foglio è vuoto. */
export function usedArea(sheet: SheetSnapshot): { lastRow: number; lastCol: number } {
  let lastRow = -1;
  let lastCol = -1;
  sheet.rows.forEach((rowId, r) => {
    sheet.cols.forEach((colId, c) => {
      if (sheet.cells[cellKey(rowId, colId)]?.input === undefined) return;
      if (r > lastRow) lastRow = r;
      if (c > lastCol) lastCol = c;
    });
  });
  return { lastRow, lastCol };
}

/** Valori formattati dell'area usata, riga per riga. */
export function sheetDisplayGrid(sheet: SheetSnapshot): string[][] {
  const { lastRow, lastCol } = usedArea(sheet);
  if (lastRow < 0) return [];
  const values = evaluateSheet(sheet);
  const grid: string[][] = [];
  for (let r = 0; r <= lastRow; r++) {
    const row: string[] = [];
    for (let c = 0; c <= lastCol; c++) {
      const key = cellKey(sheet.rows[r], sheet.cols[c]);
      const value = values.get(key) ?? null;
      row.push(formatValue(value, sheet.cells[key]?.style?.format));
    }
    grid.push(row);
  }
  return grid;
}

function escapeCell(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

/**
 * Tabella markdown dell'area usata, con le lettere di colonna come
 * intestazione e il numero di riga in prima colonna (così l'agente può
 * citare "B3"). Stringa vuota se il foglio non contiene niente.
 */
export function sheetToMarkdown(sheet: SheetSnapshot): string {
  const grid = sheetDisplayGrid(sheet);
  if (grid.length === 0) return "";
  const width = grid[0].length;
  const header = ["", ...Array.from({ length: width }, (_, c) => columnLabel(c))];
  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...grid.map((row, r) => `| ${[String(r + 1), ...row.map(escapeCell)].join(" | ")} |`),
  ];
  return lines.join("\n");
}

/** Testo semplice (valori separati da spazi), per anteprime e ricerca. */
export function sheetToPlainText(sheet: SheetSnapshot): string {
  return sheetDisplayGrid(sheet)
    .map((row) => row.filter((v) => v !== "").join(" "))
    .filter((line) => line !== "")
    .join("\n");
}
