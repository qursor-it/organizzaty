import { describe, expect, it } from "vitest";
import { evaluateSheet } from "./sheet-engine";
import { formulaToStored } from "./sheet-formula";
import { cellKey, columnIndex, type SheetSnapshot } from "./sheet-model";
import type { SheetValue } from "./sheet-values";

/** Foglio 10×5 con id leggibili (r1…, A…) e celle scritte in A1, come le scrive l'utente. */
function sheet(cells: Record<string, string>): SheetSnapshot {
  const s: SheetSnapshot = {
    v: 1,
    rows: Array.from({ length: 10 }, (_, i) => `r${i + 1}`),
    cols: ["a", "b", "c", "d", "e"],
    cells: {},
    colWidths: {},
  };
  for (const [a1, input] of Object.entries(cells)) {
    s.cells[key(s, a1)] = { input: input.startsWith("=") ? formulaToStored(input, s) : input };
  }
  return s;
}

function key(s: SheetSnapshot, a1: string): string {
  const m = /^([A-Z])(\d+)$/.exec(a1)!;
  return cellKey(s.rows[Number(m[2]) - 1], s.cols[columnIndex(m[1])]);
}

function valueOf(cells: Record<string, string>, a1: string): SheetValue {
  const s = sheet(cells);
  return evaluateSheet(s).get(key(s, a1)) ?? null;
}

// Dati comuni: una piccola tabella spese con una cella vuota (B4).
const SPESE = {
  A1: "Voce",
  B1: "Importo",
  A2: "Affitto",
  B2: "1.200,50",
  A3: "Luce",
  B3: "80",
  A4: "Gas",
};

describe("evaluateSheet", () => {
  it.each<[string, SheetValue]>([
    ["=B2+B3", 1280.5],
    ["=B2-B3*2", 1040.5],
    ["=(B2-B3)/2", 560.25],
    ["=B3*10%", 8],
    ["=2^3", 8],
    ["=-2^2", 4],
    ["=B4+1", 1], // cella vuota = 0
    ['=A3&" "&B3', "Luce 80"],
    ["=B2>B3", true],
    ['="a"="A"', true], // confronto testo senza maiuscole/minuscole
    ["=SOMMA(B2:B4)", 1280.5],
    ["=SUM(B2;B3)", 1280.5],
    ["=MEDIA(B2:B4)", 640.25], // le celle vuote non contano
    ["=MIN(B2:B3)", 80],
    ["=MAX(B2:B3)", 1200.5],
    ["=CONTA.NUMERI(A1:B4)", 2],
    ["=CONTA.VALORI(A1:B4)", 7],
    ['=CONTA.SE(A2:A4;"Luce")', 1],
    ['=SOMMA.SE(B2:B4;">100")', 1200.5],
    ["=ARROTONDA(B2/3;2)", 400.17],
    ['=SE(B2>1000;"alto";"basso")', "alto"],
    ["=SE.ERRORE(1/0;0)", 0],
    ['=CERCA.VERT("Luce";A2:B4;2;FALSO)', 80],
    ["=DATA(2026;10;16)", 46311],
    ["=MATR.SOMMA.PRODOTTO(B2:B3;B2:B3)", 1447600.25],
  ])("%s", (formula, expected) => {
    expect(valueOf({ ...SPESE, E1: formula }, "E1")).toEqual(expected);
  });

  it.each<[string, string]>([
    ["=1/0", "#DIV/0!"],
    ['="a"+1', "#VALORE!"],
    ["=PIPPO(1)", "#NOME?"],
    ["=(1+2", "#VALORE!"],
    ["=B2:B3+1", "#VALORE!"], // intervallo dove serve un valore
    ["=RADQ(-1)", "#NUM!"],
    ["=1/0+B2", "#DIV/0!"], // gli errori si propagano
  ])("%s → %s", (formula, code) => {
    expect(valueOf({ ...SPESE, E1: formula }, "E1")).toEqual({ error: code });
  });

  it("un riferimento circolare vale #CICLO! per tutte le celle del ciclo", () => {
    const s = sheet({ A1: "=B1+1", B1: "=A1+1", C1: "=A1" });
    const values = evaluateSheet(s);

    for (const a1 of ["A1", "B1", "C1"]) {
      expect(values.get(key(s, a1))).toEqual({ error: "#CICLO!" });
    }
  });

  it("eliminata la riga a cui punta, la formula vale #RIF!", () => {
    const s = sheet({ A1: "5", B1: "=A1*2" });
    s.rows = s.rows.filter((id) => id !== "r1");
    s.rows.unshift("r0");
    s.cells[cellKey("r0", "b")] = s.cells[cellKey("r1", "b")];

    expect(evaluateSheet(s).get(cellKey("r0", "b"))).toEqual({ error: "#RIF!" });
  });

  it("inserendo una riga sopra, la formula continua a calcolare sulle stesse celle", () => {
    const s = sheet({ A1: "5", A2: "=A1*2" });
    s.rows.unshift("nuova");

    expect(evaluateSheet(s).get(cellKey("r2", "a"))).toBe(10);
  });
});
