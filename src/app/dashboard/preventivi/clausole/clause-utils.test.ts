import { describe, it, expect } from "vitest";
import {
  clauseExcerpt,
  nextClausePosition,
  reorderPositions,
} from "./clause-utils";

/** Libreria di esempio già ordinata come la rende il repository. */
function libreria(): { id: string; position: number }[] {
  return [
    { id: "a", position: 0 },
    { id: "b", position: 1 },
    { id: "c", position: 2 },
  ];
}

describe("clauseExcerpt", () => {
  it("toglie i tag e normalizza gli spazi, punteggiatura compresa", () => {
    const html = "<p>Il pagamento avviene\n a <strong>30 giorni</strong>.</p>";

    expect(clauseExcerpt(html)).toBe("Il pagamento avviene a 30 giorni.");
  });

  it("decodifica le entità senza doppia decodifica di &amp;", () => {
    expect(clauseExcerpt("<p>Rossi &amp;amp; Bianchi &lt;srl&gt;</p>")).toBe(
      "Rossi &amp; Bianchi <srl>",
    );
  });

  it("tronca all'ultima parola intera e aggiunge i puntini", () => {
    const html = "<p>alfa beta gamma delta epsilon</p>";

    expect(clauseExcerpt(html, 16)).toBe("alfa beta gamma…");
  });

  it("non tronca un testo già più corto del limite", () => {
    expect(clauseExcerpt("<p>breve</p>", 16)).toBe("breve");
  });
});

describe("nextClausePosition", () => {
  it("mette la nuova clausola in fondo", () => {
    expect(nextClausePosition(libreria())).toBe(3);
  });

  it("parte da 0 sulla libreria vuota", () => {
    expect(nextClausePosition([])).toBe(0);
  });
});

describe("reorderPositions", () => {
  it("scrive solo le righe che cambiano davvero", () => {
    expect(reorderPositions(libreria(), "c", "up")).toEqual([
      { id: "c", position: 1 },
      { id: "b", position: 2 },
    ]);
  });

  it("rinumera le posizioni duplicate, dove uno scambio non sposterebbe nulla", () => {
    // Le clausole create prima di questa pagina hanno tutte position = 0.
    const tutteAZero = [
      { id: "a", position: 0 },
      { id: "b", position: 0 },
      { id: "c", position: 0 },
    ];

    expect(reorderPositions(tutteAZero, "b", "up")).toEqual([
      { id: "a", position: 1 },
      { id: "c", position: 2 },
    ]);
  });

  it.each([
    ["su dalla prima", "a", "up" as const],
    ["giù dall'ultima", "c", "down" as const],
    ["clausola sconosciuta", "zzz", "up" as const],
  ])("non produce aggiornamenti: %s", (_caso, id, direction) => {
    expect(reorderPositions(libreria(), id, direction)).toEqual([]);
  });
});
