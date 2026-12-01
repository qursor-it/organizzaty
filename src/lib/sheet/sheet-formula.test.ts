import { describe, expect, it } from "vitest";
import {
  formulaReferences,
  formulaToDisplay,
  formulaToStored,
  offsetDisplayFormula,
  parseFormula,
  FormulaSyntaxError,
} from "./sheet-formula";

const axes = { rows: ["r1", "r2", "r3"], cols: ["c1", "c2"] };

describe("formulaToStored / formulaToDisplay", () => {
  it("i riferimenti A1 diventano id, con i $ al loro posto, e tornano A1", () => {
    const stored = formulaToStored("=somma(A1:b3) + $B$2 * A$3", axes);

    expect(stored).toBe("=SOMMA({r1!c1}:{r3!c2}) + {$r2!$c2} * {$r3!c1}");
    expect(formulaToDisplay(stored, axes)).toBe("=SOMMA(A1:B3) + $B$2 * A$3");
  });

  it("dopo l'inserimento di una riga la formula punta ancora alle stesse celle", () => {
    const stored = formulaToStored("=A2+B3", axes);
    const conRigaSopra = { rows: ["r1", "nuova", "r2", "r3"], cols: axes.cols };

    expect(formulaToDisplay(stored, conRigaSopra)).toBe("=A3+B4");
  });

  it("un riferimento a una riga eliminata o fuori dal foglio diventa #RIF!", () => {
    const stored = formulaToStored("=A2+C1", axes);
    expect(stored).toBe("={r2!c1}+#RIF!");

    const senzaR2 = { rows: ["r1", "r3"], cols: axes.cols };
    expect(formulaToDisplay(stored, senzaR2)).toBe("=#RIF!+#RIF!");
  });

  it("il testo fra virgolette non viene toccato", () => {
    expect(formulaToStored('=A1&"A1;B2"', axes)).toBe('={r1!c1}&"A1;B2"');
  });

  it("un nome seguito da ( è una funzione, non un riferimento", () => {
    expect(formulaToStored("=AB1(2)", axes)).toBe("=AB1(2)");
  });
});

describe("offsetDisplayFormula", () => {
  it("sposta solo le parti relative e manda a #RIF! ciò che esce dal foglio", () => {
    expect(offsetDisplayFormula("=A1+$A$1+A$2+$B1", 1, 1, axes)).toBe("=B2+$A$1+B$2+$B2");
    expect(offsetDisplayFormula("=A1", -1, 0, axes)).toBe("=#RIF!");
  });
});

describe("parseFormula", () => {
  it("rispetta le precedenze di Excel (segno prima di ^, & dopo +)", () => {
    expect(parseFormula("=-2^2&1+1")).toEqual({
      type: "binary",
      op: "&",
      left: {
        type: "binary",
        op: "^",
        left: { type: "unary", op: "-", arg: { type: "num", value: 2 } },
        right: { type: "num", value: 2 },
      },
      right: {
        type: "binary",
        op: "+",
        left: { type: "num", value: 1 },
        right: { type: "num", value: 1 },
      },
    });
  });

  it("accetta virgola decimale, ; come separatore e argomenti omessi", () => {
    expect(parseFormula("=SE(VERO;;1,5)")).toEqual({
      type: "call",
      name: "SE",
      args: [{ type: "bool", value: true }, { type: "empty" }, { type: "num", value: 1.5 }],
    });
  });

  it.each(["=(1+2", "=1+", '="aperto', "=SOMMA(1 2)", "=A1 B1", "=1@2"])(
    "%s è un errore di sintassi",
    (formula) => {
      expect(() => parseFormula(formula)).toThrow(FormulaSyntaxError);
    },
  );
});

describe("formulaReferences", () => {
  it("celle e intervalli nell'ordine in cui compaiono, anche a formula incompleta", () => {
    expect(formulaReferences("=SOMMA(B2:A4)+$C$1*(D1:")).toEqual([
      { top: 1, bottom: 3, left: 0, right: 1 },
      { top: 0, bottom: 0, left: 2, right: 2 },
      { top: 0, bottom: 0, left: 3, right: 3 },
    ]);
  });

  it.each(["testo A1", '="A1', "=SOMMA("])("%j non ha riferimenti", (text) => {
    expect(formulaReferences(text)).toEqual([]);
  });
});
