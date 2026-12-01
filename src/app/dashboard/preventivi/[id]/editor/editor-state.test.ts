import { describe, expect, it } from "vitest";
import { QUOTE_DOC_SECTION_LABELS } from "@/lib/quote-doc/view-model";
import type { QuoteWithLines } from "@/modules/quotes/quote.types";
import { createQuote } from "@/tests/factories";
import {
  SECTION_KEYS,
  buildSaveRequest,
  computePreviewTotals,
  emptyPhase,
  initialEditorState,
  moveBy,
  moveItem,
  parseAmountInput,
  parseDaysInput,
  reconcileSavedIds,
  totalEffortDays,
  type ClauseState,
  type PhaseState,
  type QuoteEditorState,
} from "./editor-state";

function phase(over: Partial<PhaseState> = {}): PhaseState {
  return { ...emptyPhase(), title: "Analisi", unitPrice: "1000", ...over };
}

function editorState(over: Partial<QuoteEditorState> = {}): QuoteEditorState {
  return {
    title: "Portale clienti",
    subtitle: "",
    subject: "",
    clientId: "client-1",
    issueDate: "2026-03-01",
    validUntil: "",
    introHtml: "",
    lines: [],
    timelineItems: [],
    sectionsConfig: SECTION_KEYS.map((key) => ({
      key,
      title: "",
      enabled: false,
      contentHtml: "",
    })),
    clauses: [],
    ...over,
  };
}

describe("initialEditorState", () => {
  it("porta fasi e clausole del preventivo, con l'importo già moltiplicato per la quantità", () => {
    const quote: QuoteWithLines = {
      ...createQuote(),
      lines: [
        {
          id: "line-b",
          position: 1,
          title: "Sviluppo",
          description: "Testo semplice",
          subtitle: null,
          deliverable: null,
          effortDays: 5,
          descriptionHtml: null,
          quantity: 2,
          unitPrice: 100,
          taxRate: 22,
          discountAmount: 10,
          lineTotal: 190,
        },
        {
          id: "line-a",
          position: 0,
          title: "Analisi",
          description: null,
          subtitle: "Settimana 1",
          deliverable: "Documento",
          effortDays: null,
          descriptionHtml: "<p>Dettaglio</p>",
          quantity: 1,
          unitPrice: 500,
          taxRate: 0,
          discountAmount: 0,
          lineTotal: 500,
        },
      ],
    };

    const state = initialEditorState(quote);

    expect(state.lines.map((l) => l.title)).toEqual(["Analisi", "Sviluppo"]);
    expect(state.lines[1]).toMatchObject({
      id: "line-b",
      unitPrice: "200",
      effortDays: "5",
      discountAmount: 10,
      taxRate: 22,
      // Testo semplice conservato solo per le righe senza rich-text.
      description: "Testo semplice",
    });
    expect(state.lines[0].description).toBe("");
  });

  it("mostra tutte le sezioni note, tiene le personalizzate, scarta le chiavi sconosciute", () => {
    const quote = createQuote({
      sectionsConfig: [
        { key: "garanzia", enabled: true, position: 0, contentHtml: "<p>12 mesi</p>" },
        // Chiave fuori dall'enum (dato migrato): non deve arrivare al payload.
        { key: "vecchia_sezione", enabled: true, position: 1 } as never,
        { key: "custom-abc", title: "Tecnologie", enabled: true, position: 2 },
      ],
    });

    const state = initialEditorState(quote);

    expect(state.sectionsConfig).toHaveLength(SECTION_KEYS.length + 1);
    expect(state.sectionsConfig.slice(0, 2)).toEqual([
      { key: "garanzia", title: "", enabled: true, contentHtml: "<p>12 mesi</p>" },
      { key: "custom-abc", title: "Tecnologie", enabled: true, contentHtml: "" },
    ]);
    expect(state.sectionsConfig.filter((s) => s.enabled)).toHaveLength(2);
  });
});

describe("buildSaveRequest", () => {
  it("manda il documento intero, con quantità 1 e posizioni dall'ordine delle liste", () => {
    const { payload } = buildSaveRequest(
      editorState({
        lines: [phase({ title: "Analisi" }), phase({ title: "Sviluppo", unitPrice: "2500,50" })],
        timelineItems: [
          { key: "t1", label: "Avvio", period: "Settimana 1" },
        ],
        clauses: [
          { key: "c1", title: "Pagamenti", bodyHtml: "<p>30 giorni</p>" },
          {
            key: "c2",
            title: "Recesso",
            bodyHtml: "<p>Preavviso</p>",
            sourceTemplateId: "tpl-1",
          },
        ],
      }),
      "2026-03-01T10:00:00.000Z",
    );

    expect(payload.lines).toEqual([
      { title: "Analisi", quantity: 1, unitPrice: 1000, taxRate: 0, discountAmount: 0 },
      { title: "Sviluppo", quantity: 1, unitPrice: 2500.5, taxRate: 0, discountAmount: 0 },
    ]);
    expect(payload.timelineItems).toEqual([{ label: "Avvio", period: "Settimana 1" }]);
    expect(payload.clauses).toEqual([
      { title: "Pagamenti", bodyHtml: "<p>30 giorni</p>", position: 0 },
      {
        title: "Recesso",
        bodyHtml: "<p>Preavviso</p>",
        position: 1,
        sourceTemplateId: "tpl-1",
      },
    ]);
    expect(payload.sectionsConfig.map((s) => s.position)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(payload.expectedUpdatedAt).toBe("2026-03-01T10:00:00.000Z");
  });

  it("scarta le righe incomplete senza spostare le posizioni di quelle valide", () => {
    const request = buildSaveRequest(
      editorState({
        lines: [
          phase({ key: "f1", title: "" }),
          phase({ key: "f2", title: "Sviluppo" }),
        ],
        timelineItems: [
          { key: "t1", label: "Avvio", period: "" },
          { key: "t2", label: "Consegna", period: "Settimana 6" },
        ],
        clauses: [
          { key: "c1", title: "Senza testo", bodyHtml: "" },
          { key: "c2", title: "Pagamenti", bodyHtml: "<p>30 giorni</p>" },
        ],
      }),
      "2026-03-01T10:00:00.000Z",
    );

    expect(request.payload.lines.map((l) => l.title)).toEqual(["Sviluppo"]);
    expect(request.payload.timelineItems).toEqual([
      { label: "Consegna", period: "Settimana 6" },
    ]);
    expect(request.payload.clauses).toEqual([
      { title: "Pagamenti", bodyHtml: "<p>30 giorni</p>", position: 0 },
    ]);
    // Le chiavi inviate seguono le posizioni effettive del payload, non gli
    // indici nello stato: è l'aggancio della riconciliazione degli id.
    expect(request.sentLineKeys).toEqual(["f2"]);
    expect(request.sentClauseKeys).toEqual(["c2"]);
  });

  it("conserva id, sconto, aliquota e descrizione testuale delle righe già salvate", () => {
    const { payload } = buildSaveRequest(
      editorState({
        lines: [
          phase({
            id: "line-1",
            discountAmount: 50,
            taxRate: 22,
            description: "Testo del form classico",
          }),
          phase({ title: "Con rich-text", description: "vecchio", descriptionHtml: "<p>Nuovo</p>" }),
        ],
      }),
      "2026-03-01T10:00:00.000Z",
    );

    expect(payload.lines[0]).toMatchObject({
      id: "line-1",
      discountAmount: 50,
      taxRate: 22,
      description: "Testo del form classico",
    });
    // Con una descrizione ricca il testo semplice lo deriva il service.
    expect(payload.lines[1]).not.toHaveProperty("description");
    expect(payload.lines[1].descriptionHtml).toBe("<p>Nuovo</p>");
  });

  it("include solo le sezioni con contenuto, ma tiene l'interruttore di tutte", () => {
    const state = editorState();
    state.sectionsConfig[1] = {
      key: state.sectionsConfig[1].key,
      title: "",
      enabled: true,
      contentHtml: "<p>Testo</p>",
    };

    const { payload } = buildSaveRequest(state, "2026-03-01T10:00:00.000Z");

    expect(payload.sectionsConfig[1]).toMatchObject({
      enabled: true,
      contentHtml: "<p>Testo</p>",
    });
    expect(payload.sectionsConfig[0]).not.toHaveProperty("contentHtml");
  });
});

describe("numeri digitati", () => {
  it.each([
    ["", 0],
    ["  ", 0],
    ["1500", 1500],
    ["1234,56", 1234.56],
    ["abc", 0],
    // Lo schema pretende un importo non negativo: si stringe invece di far
    // fallire il salvataggio dell'intero documento.
    ["-10", 0],
  ])("parseAmountInput(%j) = %s", (input, expected) => {
    expect(parseAmountInput(input)).toBe(expected);
  });

  it.each([
    ["", undefined],
    ["0", 0],
    ["0,5", 0.5],
    ["12", 12],
    ["-3", 0],
    ["99999", 9999.99],
  ])("parseDaysInput(%j) = %s", (input, expected) => {
    expect(parseDaysInput(input)).toBe(expected);
  });
});

describe("riordino", () => {
  it("sposta l'elemento e ne rinumera le posizioni nel payload", () => {
    const lines = [
      phase({ key: "f1", title: "Analisi" }),
      phase({ key: "f2", title: "Sviluppo" }),
      phase({ key: "f3", title: "Collaudo" }),
    ];

    const moved = moveBy(lines, 2, -1);
    const { payload } = buildSaveRequest(
      editorState({ lines: moved }),
      "2026-03-01T10:00:00.000Z",
    );

    expect(moved.map((l) => l.title)).toEqual(["Analisi", "Collaudo", "Sviluppo"]);
    expect(payload.lines.map((l) => l.title)).toEqual([
      "Analisi",
      "Collaudo",
      "Sviluppo",
    ]);
  });

  it("restituisce l'array originale se lo spostamento esce dalla lista", () => {
    const items = [1, 2, 3];
    expect(moveBy(items, 0, -1)).toBe(items);
    expect(moveBy(items, 2, 1)).toBe(items);
    expect(moveItem(items, 1, 1)).toBe(items);
  });
});

describe("reconcileSavedIds", () => {
  it("assegna gli id per chiave inviata anche se nel frattempo l'ordine è cambiato", () => {
    const sent = ["f1", "f2"];
    // Dopo la partenza del salvataggio l'utente inverte le due fasi e
    // continua a scrivere sulla prima.
    const current = [
      phase({ key: "f2", title: "Sviluppo" }),
      phase({ key: "f1", title: "Analisi rivista" }),
    ];

    const next = reconcileSavedIds(current, sent, [
      { id: "db-1", position: 0 },
      { id: "db-2", position: 1 },
    ]);

    expect(next.map((l) => [l.key, l.id, l.title])).toEqual([
      ["f2", "db-2", "Sviluppo"],
      ["f1", "db-1", "Analisi rivista"],
    ]);
  });

  it("non tocca chi ha già un id e lascia l'array com'è quando non c'è nulla da fare", () => {
    const current = [phase({ key: "f1", id: "db-1" })];

    expect(reconcileSavedIds(current, ["f1"], [{ id: "altro", position: 0 }])).toBe(
      current,
    );
    // Salvataggio fallito o azione che non riporta le righe: nessuna modifica.
    expect(reconcileSavedIds(current, ["f1"], undefined)).toBe(current);
  });

  it("azzera l'id di una riga rimasta fuori dall'invio", () => {
    const clauses: ClauseState[] = [
      { key: "c1", id: "db-1", title: "", bodyHtml: "" },
      { key: "c2", title: "Pagamenti", bodyHtml: "<p>30 giorni</p>" },
    ];

    // Solo c2 è stata inviata: il salvataggio ha cancellato c1 dal database,
    // tenerne l'id farebbe fallire il salvataggio successivo.
    const next = reconcileSavedIds(clauses, ["c2"], [{ id: "db-2", position: 0 }]);

    expect(next[0].id).toBeUndefined();
    expect(next[1].id).toBe("db-2");
  });
});

describe("totali e giornate dell'anteprima", () => {
  const lines = [
    phase({ unitPrice: "1000", effortDays: "5" }),
    phase({ unitPrice: "500,50", discountAmount: 0.5, effortDays: "0,5" }),
  ];

  it("somma le fasi e applica aliquota e sconto del preventivo (regime ordinario)", () => {
    const totals = computePreviewTotals(lines, {
      discountAmount: 100,
      issuerTaxRegime: "ordinario",
      contributoPrevidenzialeRate: 0,
      taxRate: 22,
      marcaDaBolloApplied: false,
      marcaDaBolloAmount: 0,
    });

    expect(totals.subtotalAmount).toBe(1500);
    expect(totals.taxAmount).toBe(308);
    expect(totals.totalAmount).toBe(1708);
  });

  it("in regime forfettario non applica IVA", () => {
    const totals = computePreviewTotals(lines, {
      discountAmount: 0,
      issuerTaxRegime: "forfettario",
      contributoPrevidenzialeRate: 0,
      taxRate: 22,
      marcaDaBolloApplied: true,
      marcaDaBolloAmount: 2,
    });

    expect(totals.taxAmount).toBe(0);
    expect(totals.totalAmount).toBe(1502);
  });

  it("somma le giornate solo se qualche fase le dichiara", () => {
    expect(totalEffortDays(lines)).toBe(5.5);
    expect(totalEffortDays([phase({ effortDays: "" })])).toBeNull();
  });
});

it("SECTION_KEYS copre esattamente le sezioni note al renderer", () => {
  expect(SECTION_KEYS).toEqual(Object.keys(QUOTE_DOC_SECTION_LABELS));
});
