// @vitest-environment node
// Ambiente node esplicito per il describe "proiezioni reali" più sotto: usa
// @tiptap/html/server (vedi src/lib/collab/render.ts), la variante che gira
// in Node puro — la variante browser esploderebbe qui ("generateJSON can only
// be used in a browser environment").
import { describe, it, expect } from "vitest";
import { generateHTML } from "@tiptap/html/server";
import { collabExtensions } from "./collab/extensions";
import { extractMentionIds, diffMentionIds, htmlToSnippet } from "./mentions";

/**
 * mentions.ts è framework-free (niente DOM): il parsing è via regex
 * tollerante su un frammento di HTML prodotto da TipTap (span
 * data-type="mention" data-id="…").
 */

describe("extractMentionIds", () => {
  it("estrae l'id da una mention con ordine attributi standard", () => {
    const html = '<p>Ciao <span data-type="mention" data-id="u1">@Mario</span>!</p>';
    expect(extractMentionIds(html)).toEqual(["u1"]);
  });

  it("tollera HTML malformato ma valido (ordine attributi invertito, apici misti, attributi extra frapposti)", () => {
    const html =
      '<span class="mention" data-id=\'u2\' data-type="mention" data-label="Mario" contenteditable="false">@Mario</span>';
    expect(extractMentionIds(html)).toEqual(["u2"]);
  });

  it("più mention distinte, in ordine di apparizione", () => {
    const html =
      '<p><span data-type="mention" data-id="u1">@A</span> e <span data-type="mention" data-id="u2">@B</span></p>';
    expect(extractMentionIds(html)).toEqual(["u1", "u2"]);
  });

  it("duplicati collassati (mantiene solo la prima occorrenza)", () => {
    const html =
      '<span data-type="mention" data-id="u1">@A</span> ... <span data-type="mention" data-id="u1">@A</span>';
    expect(extractMentionIds(html)).toEqual(["u1"]);
  });

  it("nessuna mention → array vuoto", () => {
    expect(extractMentionIds("<p>Testo semplice senza mention</p>")).toEqual([]);
  });

  it("span senza data-type=mention non viene raccolto", () => {
    const html = '<span data-id="u1">non è una mention</span>';
    expect(extractMentionIds(html)).toEqual([]);
  });

  it("null/undefined/stringa vuota → array vuoto, non lancia", () => {
    expect(extractMentionIds(null)).toEqual([]);
    expect(extractMentionIds(undefined)).toEqual([]);
    expect(extractMentionIds("")).toEqual([]);
  });

  it("HTML malformato non lancia (tag non chiuso)", () => {
    const html = '<div><span data-type="mention" data-id="u1"';
    expect(() => extractMentionIds(html)).not.toThrow();
    expect(extractMentionIds(html)).toEqual([]);
  });
});

describe("diffMentionIds", () => {
  it("id presenti in next ma non in prev sono 'aggiunti'", () => {
    const prev = '<span data-type="mention" data-id="u1">@A</span>';
    const next =
      '<span data-type="mention" data-id="u1">@A</span> <span data-type="mention" data-id="u2">@B</span>';
    expect(diffMentionIds(prev, next)).toEqual(["u2"]);
  });

  it("id rimossi da next non contano come aggiunti", () => {
    const prev =
      '<span data-type="mention" data-id="u1">@A</span> <span data-type="mention" data-id="u2">@B</span>';
    const next = '<span data-type="mention" data-id="u1">@A</span>';
    expect(diffMentionIds(prev, next)).toEqual([]);
  });

  it("mention invariate → nessun aggiunto", () => {
    const html = '<span data-type="mention" data-id="u1">@A</span>';
    expect(diffMentionIds(html, html)).toEqual([]);
  });

  it("prev null/undefined/vuota → tutte le mention di next sono aggiunte", () => {
    const next = '<span data-type="mention" data-id="u1">@A</span>';
    for (const prev of [null, undefined, ""] as const) {
      expect(diffMentionIds(prev, next), String(prev)).toEqual(["u1"]);
    }
  });
});

describe("htmlToSnippet", () => {
  it("rimuove i tag HTML lasciando solo il testo", () => {
    const html = "<p>Ciao <strong>Mario</strong>, come va?</p>";
    expect(htmlToSnippet(html)).toBe("Ciao Mario, come va?");
  });

  it("collassa spazi multipli generati dalla rimozione dei tag", () => {
    const html = "<p>Riga uno</p><p>Riga due</p>";
    expect(htmlToSnippet(html)).toBe("Riga uno Riga due");
  });

  it("separa titolo e contenuto di un toggle e le celle di una tabella", () => {
    expect(
      htmlToSnippet('<details><summary>Titolo</summary><div data-type="detailsContent"><p>Corpo</p></div></details>'),
    ).toBe("Titolo Corpo");
    expect(htmlToSnippet("<table><tbody><tr><td><p>a</p></td><td>b</td></tr></tbody></table>")).toBe("a b");
  });

  it("tronca oltre il max di default (140) aggiungendo l'ellissi", () => {
    const longText = "a".repeat(200);
    const result = htmlToSnippet(`<p>${longText}</p>`);
    expect(result.length).toBe(141); // 140 caratteri + ellissi
    expect(result.endsWith("…")).toBe(true);
    expect(result.startsWith("a".repeat(140))).toBe(true);
  });

  it("non tronca se il testo è sotto il max (nessuna ellissi); rispetta un max custom", () => {
    expect(htmlToSnippet("<p>Breve</p>")).toBe("Breve");
    const result = htmlToSnippet("<p>abcdefghij</p>", 5);
    expect(result).toBe("abcde…");
  });
});

/**
 * Fase 4: extract/diff su HTML prodotto DAVVERO da `collabExtensions()` +
 * `generateHTML` (stesso schema/pipeline del sidecar in render.ts::ydocToHtml
 * — mai HTML scritto a mano), con nodi mention in mezzo a markup StarterKit
 * (paragrafi, grassetto, liste): copre il caso reale, non solo il subset
 * regex-friendly dei test sopra.
 */
describe("extractMentionIds / diffMentionIds su proiezioni reali (generateHTML + collabExtensions)", () => {
  function render(json: Record<string, unknown>): string {
    return generateHTML(json, collabExtensions());
  }

  it("estrae l'id da una mention generata dallo schema reale, in mezzo a testo formattato", () => {
    const html = render({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Ciao ", marks: [] },
            { type: "mention", attrs: { id: "u1", label: "Mario Rossi" } },
            { type: "text", text: ", guarda " },
            { type: "text", text: "questo", marks: [{ type: "bold" }] },
          ],
        },
      ],
    });

    expect(html).toContain('data-type="mention"');
    expect(extractMentionIds(html)).toEqual(["u1"]);
  });

  it("più mention distinte dentro una lista puntata, in ordine di apparizione", () => {
    const html = render({
      type: "doc",
      content: [
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "mention", attrs: { id: "u1", label: "Anna" } }],
                },
              ],
            },
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "mention", attrs: { id: "u2", label: "Marco" } }],
                },
              ],
            },
          ],
        },
      ],
    });

    expect(extractMentionIds(html)).toEqual(["u1", "u2"]);
  });

  it("nessun nodo mention nel documento → nessun id estratto", () => {
    const html = render({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Solo testo formattato", marks: [{ type: "italic" }] }],
        },
      ],
    });

    expect(extractMentionIds(html)).toEqual([]);
  });

  it("diff su due proiezioni reali: la mention aggiunta in un secondo giro di editing viene rilevata", () => {
    const before = render({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "mention", attrs: { id: "u1", label: "Anna" } }],
        },
      ],
    });
    const after = render({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "mention", attrs: { id: "u1", label: "Anna" } },
            { type: "text", text: " e " },
            { type: "mention", attrs: { id: "u2", label: "Marco" } },
          ],
        },
      ],
    });

    expect(diffMentionIds(before, after)).toEqual(["u2"]);
  });

  it("stesso documento renderizzato due volte → diff vuoto (nessuna mention 'nuova' su un re-save senza modifiche)", () => {
    const json = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "mention", attrs: { id: "u1", label: "Anna" } }],
        },
      ],
    };

    expect(diffMentionIds(render(json), render(json))).toEqual([]);
  });
});
