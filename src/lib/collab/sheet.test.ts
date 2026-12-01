import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  deleteCols,
  deleteRows,
  insertRows,
  patchCellStyles,
  seedSheetDoc,
  setCellInput,
  sheetFromDoc,
} from "./sheet";
import { evaluateSheet } from "@/lib/sheet/sheet-engine";
import { SHEET_MAX_ROWS, type SheetSnapshot } from "@/lib/sheet/sheet-model";

const BASE: SheetSnapshot = {
  v: 1,
  rows: ["r1", "r2"],
  cols: ["a", "b"],
  cells: {
    "r1:a": { input: "10", style: { bold: true } },
    "r2:a": { input: "={r1!a}*2" },
  },
  colWidths: { b: 200 },
};

function seeded(): Y.Doc {
  const doc = new Y.Doc();
  seedSheetDoc(doc, BASE);
  return doc;
}

/** Due client che partono dallo stesso stato e poi si scambiano gli aggiornamenti. */
function twoClients(): [Y.Doc, Y.Doc, () => void] {
  const a = seeded();
  const b = new Y.Doc();
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  const sync = () => {
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
  };
  return [a, b, sync];
}

describe("doc Yjs del foglio", () => {
  it("seminato da un foglio, lo restituisce identico; una seconda semina non fa niente", () => {
    const doc = seeded();
    seedSheetDoc(doc, { ...BASE, rows: ["x1"] });

    expect(sheetFromDoc(doc)).toEqual(BASE);
  });

  it("due semine contemporanee dello stesso contenuto non raddoppiano le righe", () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    seedSheetDoc(a, BASE);
    seedSheetDoc(b, BASE);
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));

    expect(sheetFromDoc(a).rows).toEqual(["r1", "r2"]);
  });

  it("riga inserita da uno mentre l'altro modifica la formula: convergono e il calcolo resta giusto", () => {
    const [a, b, sync] = twoClients();
    const [nuova] = insertRows(a, 0);
    setCellInput(b, "r1", "a", "7");
    sync();

    const sheet = sheetFromDoc(a);
    expect(sheetFromDoc(b)).toEqual(sheet);
    expect(sheet.rows).toEqual([nuova, "r1", "r2"]);
    expect(evaluateSheet(sheet).get("r2:a")).toBe(14);
  });

  it("testo e formattazione della stessa cella scritti insieme sopravvivono entrambi", () => {
    const [a, b, sync] = twoClients();
    setCellInput(a, "r1", "b", "nuovo");
    patchCellStyles(b, ["r1:b"], { color: "#ff0000" });
    sync();

    expect(sheetFromDoc(a).cells["r1:b"]).toEqual({ input: "nuovo", style: { color: "#ff0000" } });
  });

  it("la formattazione si fonde con quella esistente e un campo undefined la toglie", () => {
    const doc = seeded();
    patchCellStyles(doc, ["r1:a"], { italic: true });
    expect(sheetFromDoc(doc).cells["r1:a"].style).toEqual({ bold: true, italic: true });

    patchCellStyles(doc, ["r1:a"], { bold: undefined, italic: undefined });
    expect(sheetFromDoc(doc).cells["r1:a"]).toEqual({ input: "10" });
  });

  it("eliminare righe e colonne toglie anche le loro celle, ma ne lascia sempre almeno una", () => {
    const doc = seeded();
    deleteRows(doc, ["r1"]);
    deleteCols(doc, ["b"]);
    deleteRows(doc, ["r2"]); // l'ultima riga resta

    expect(sheetFromDoc(doc)).toEqual({
      v: 1,
      rows: ["r2"],
      cols: ["a"],
      cells: { "r2:a": { input: "={r1!a}*2" } },
      colWidths: {},
    });
  });

  it("non inserisce oltre il limite di righe", () => {
    const doc = seeded();
    expect(insertRows(doc, 0, SHEET_MAX_ROWS)).toHaveLength(SHEET_MAX_ROWS - 2);
    expect(insertRows(doc, 0)).toEqual([]);
  });
});
