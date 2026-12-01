import { describe, it, expect } from "vitest";
import * as Y from "yjs";
import {
  CANVAS_ELEMENTS_KEY,
  CANVAS_FILES_KEY,
  applyElementsToMap,
  canvasSceneJson,
  elementsFromDoc,
  filesFromDoc,
  isCanvasElement,
  parseScene,
} from "./canvas";

function makeDoc(): Y.Doc {
  return new Y.Doc();
}

function el(id: string, version: number, nonce: number, extra?: Record<string, unknown>) {
  return { id, version, versionNonce: nonce, ...extra };
}

describe("isCanvasElement", () => {
  it("valido con id string e version number", () => {
    expect(isCanvasElement({ id: "a", version: 1, versionNonce: 0 })).toBe(true);
  });

  it("rifiuta null, primitivi, id non-string e version mancante", () => {
    const casi = [
      ["null (guardia esplicita, typeof null è 'object')", null],
      ["primitivo (numero)", 42],
      ["id di tipo sbagliato (non string)", { id: 123, version: 1 }],
      ["version mancante", { id: "a" }],
    ] as const;
    for (const [label, value] of casi) {
      expect(isCanvasElement(value), label).toBe(false);
    }
  });
});

describe("elementsFromDoc", () => {
  it("mappa vuota restituisce array vuoto", () => {
    const doc = makeDoc();
    expect(elementsFromDoc(doc)).toEqual([]);
  });

  it("ordina per index fractional (z-order)", () => {
    const doc = makeDoc();
    const map = doc.getMap(CANVAS_ELEMENTS_KEY);
    map.set("b", el("b", 1, 0, { index: "a1" }));
    map.set("a", el("a", 1, 0, { index: "a0" }));
    map.set("c", el("c", 1, 0, { index: "a2" }));
    const result = elementsFromDoc(doc);
    expect(result.map((e) => e.id)).toEqual(["a", "b", "c"]);
  });

  it("filtra garbage (valori non-CanvasElement)", () => {
    const doc = makeDoc();
    const map = doc.getMap(CANVAS_ELEMENTS_KEY);
    map.set("ok", el("ok", 1, 0));
    map.set("bad1", "not an element" as unknown);
    map.set("bad2", { id: 42, version: "wrong" } as unknown);
    expect(elementsFromDoc(doc)).toHaveLength(1);
    expect(elementsFromDoc(doc)[0].id).toBe("ok");
  });
});

describe("canvasSceneJson", () => {
  it("mappa vuota produce '[]'", () => {
    const doc = makeDoc();
    expect(canvasSceneJson(doc)).toBe("[]");
  });

  it("serializza elementi ordinati (array legacy senza file)", () => {
    const doc = makeDoc();
    const map = doc.getMap(CANVAS_ELEMENTS_KEY);
    map.set("x", el("x", 2, 0, { index: "a1" }));
    map.set("y", el("y", 1, 0, { index: "a0" }));
    const json = JSON.parse(canvasSceneJson(doc));
    expect(json[0].id).toBe("y");
    expect(json[1].id).toBe("x");
  });

  it("con file produce envelope { elements, files }", () => {
    const doc = makeDoc();
    doc.getMap(CANVAS_ELEMENTS_KEY).set("a", el("a", 1, 0));
    doc
      .getMap(CANVAS_FILES_KEY)
      .set("f1", { attachmentId: "att1", mimeType: "image/png" });
    const json = JSON.parse(canvasSceneJson(doc));
    expect(json.elements).toHaveLength(1);
    expect(json.files.f1.attachmentId).toBe("att1");
  });
});

describe("filesFromDoc", () => {
  it("filtra valori non-CanvasFileRef", () => {
    const doc = makeDoc();
    const map = doc.getMap(CANVAS_FILES_KEY);
    map.set("ok", { attachmentId: "att1", mimeType: "image/png" });
    map.set("bad", { attachmentId: 42 });
    expect(filesFromDoc(doc)).toEqual({
      ok: { attachmentId: "att1", mimeType: "image/png" },
    });
  });
});

describe("parseScene", () => {
  it("null/undefined/stringa vuota restituiscono scena vuota", () => {
    expect(parseScene(null)).toEqual({ elements: [], files: {} });
    expect(parseScene(undefined)).toEqual({ elements: [], files: {} });
    expect(parseScene("")).toEqual({ elements: [], files: {} });
  });

  it("JSON oggetto senza elements restituisce scena vuota", () => {
    expect(parseScene('{"id":"a"}')).toEqual({ elements: [], files: {} });
  });

  it("garbage, array legacy, envelope e filtro dei non validi: un caso per ramo", () => {
    const casi: [string, string, string[], Record<string, unknown>][] = [
      [
        "HTML garbage (JSON.parse fallisce, catch)",
        "<p>hello</p>",
        [],
        {},
      ],
    [
      "array legacy con elementi",
      JSON.stringify([el("a", 1, 0), el("b", 2, 100)]),
      ["a", "b"],
      {},
    ],
    [
      "envelope { elements, files }",
      JSON.stringify({
        elements: [el("a", 1, 0)],
        files: { f1: { attachmentId: "att1", mimeType: "image/png" }, bad: 42 },
      }),
      ["a"],
      { f1: { attachmentId: "att1", mimeType: "image/png" } },
    ],
    [
      "filtra elementi non validi dall'array legacy",
      JSON.stringify([el("a", 1, 0), "bad", { id: 42 }]),
      ["a"],
      {},
    ],
    ];
    for (const [label, input, expectedIds, expectedFiles] of casi) {
      const result = parseScene(input);
      expect(result.elements.map((e) => e.id), label).toEqual(expectedIds);
      expect(result.files, label).toEqual(expectedFiles);
    }
  });

  it("roundtrip: canvasSceneJson → parseScene", () => {
    const doc = makeDoc();
    doc.getMap(CANVAS_ELEMENTS_KEY).set("a", el("a", 1, 0));
    doc
      .getMap(CANVAS_FILES_KEY)
      .set("f1", { attachmentId: "att1", mimeType: "image/png" });
    const parsed = parseScene(canvasSceneJson(doc));
    expect(parsed.elements).toHaveLength(1);
    expect(parsed.files.f1.attachmentId).toBe("att1");
  });
});

describe("applyElementsToMap (LWW)", () => {
  it("inserisce in mappa vuota", () => {
    const doc = makeDoc();
    const map = doc.getMap(CANVAS_ELEMENTS_KEY);
    const writes = applyElementsToMap(map, [el("a", 1, 100)]);
    expect(writes).toBe(1);
    expect(map.get("a")).toEqual(el("a", 1, 100));
  });

  it("version maggiore vince", () => {
    const doc = makeDoc();
    const map = doc.getMap(CANVAS_ELEMENTS_KEY);
    map.set("a", el("a", 1, 100));
    const writes = applyElementsToMap(map, [el("a", 2, 200)]);
    expect(writes).toBe(1);
    expect((map.get("a") as { version: number }).version).toBe(2);
  });

  it("version minore perde (no-op)", () => {
    const doc = makeDoc();
    const map = doc.getMap(CANVAS_ELEMENTS_KEY);
    map.set("a", el("a", 3, 100));
    const writes = applyElementsToMap(map, [el("a", 2, 50)]);
    expect(writes).toBe(0);
    expect((map.get("a") as { version: number }).version).toBe(3);
  });

  it("stessa version, nonce minore vince (tiebreak)", () => {
    const doc = makeDoc();
    const map = doc.getMap(CANVAS_ELEMENTS_KEY);
    map.set("a", el("a", 5, 200));
    const writes = applyElementsToMap(map, [el("a", 5, 100)]);
    expect(writes).toBe(1);
    expect((map.get("a") as { versionNonce: number }).versionNonce).toBe(100);
  });

  it("stessa version e nonce: no-op", () => {
    const doc = makeDoc();
    const map = doc.getMap(CANVAS_ELEMENTS_KEY);
    map.set("a", el("a", 5, 100));
    const writes = applyElementsToMap(map, [el("a", 5, 100)]);
    expect(writes).toBe(0);
  });

  it("mutazione in place di Excalidraw (stesso riferimento) viene sincronizzata", () => {
    // Excalidraw muta gli elementi in place durante drag/disegno: al secondo
    // onChange l'oggetto passato è LO STESSO del primo, con version bumpata.
    // Senza clone in scrittura `existing` ed `el` sarebbero lo stesso oggetto
    // e il confronto version non scatterebbe mai (disegni persi al reload).
    const doc = makeDoc();
    const map = doc.getMap(CANVAS_ELEMENTS_KEY);
    const live = { ...el("a", 1, 100), points: [[0, 0]] };
    applyElementsToMap(map, [live]);

    live.version = 2;
    live.points.push([10, 10]);
    const writes = applyElementsToMap(map, [live]);

    expect(writes).toBe(1);
    const stored = map.get("a") as { version: number; points: number[][] };
    expect(stored.version).toBe(2);
    expect(stored.points).toHaveLength(2);
    expect(stored).not.toBe(live);
  });

  it("elementi senza id vengono ignorati", () => {
    const doc = makeDoc();
    const map = doc.getMap(CANVAS_ELEMENTS_KEY);
    const writes = applyElementsToMap(map, [
      { id: "", version: 1, versionNonce: 0 },
    ]);
    expect(writes).toBe(0);
  });
});
