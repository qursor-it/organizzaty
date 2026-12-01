import { describe, expect, it } from "vitest";
import { cell, safeName } from "./member-exit.export";

describe("cell: protezione dalle formule", () => {
  it("antepone un apice a ogni testo che comincia come una formula", () => {
    for (const t of ["=SUM(A1)", "+1+2", "@cmd", "-1+cmd|' /C calc'!A0", "-2+HYPERLINK(\"x\")", "-cmd", "\tx"]) {
      expect(cell(t), t).toMatch(/^"?'/);
    }
  });
  it("lascia stare i numeri negativi puri e il testo normale", () => {
    expect(cell("-12")).toBe("-12");
    expect(cell("-12,50")).toBe("-12,50");
    expect(cell("-12.5")).toBe("-12.5");
    expect(cell("ciao")).toBe("ciao");
  });
  it("quota separatore, virgolette e a capo", () => {
    expect(cell("a;b")).toBe('"a;b"');
    expect(cell('a"b')).toBe('"a""b"');
    expect(cell("a\nb")).toBe('"a\nb"');
  });
});

describe("safeName", () => {
  it("non restituisce mai ., .. o vuoto", () => {
    for (const n of [".", "..", "...", "", "  ", ". ."]) expect(safeName(n), JSON.stringify(n)).toBe("_");
  });
  it("toglie separatori, punti e spazi finali", () => {
    expect(safeName("a/b\\c")).toBe("a_b_c");
    expect(safeName("nome. ")).toBe("nome");
    expect(safeName("../x")).toBe(".._x");
  });
});
