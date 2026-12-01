// @vitest-environment node
// Ambiente node esplicito (non jsdom): vedi src/lib/collab/render.test.ts per
// lo stesso pragma sullo stesso motivo — @tiptap/html/server è la variante
// che gira in Node puro (usa un DOM virtuale, zeed-dom); la variante browser
// di @tiptap/html esploderebbe qui ("generateJSON can only be used in a
// browser environment").
import { describe, expect, it } from "vitest";
import { generateHTML } from "@tiptap/html/server";
import { commentEditorExtensions } from "./comment-editor";

/**
 * Fallback (b) della strategia di test per la suggestion @mention (vedi
 * report Fase 3): simulare la digitazione "@" dentro un editor Tiptap montato
 * in jsdom è fragile — il plugin `@tiptap/suggestion` guida la UI da eventi
 * ProseMirror (composition/beforeinput) che jsdom supporta solo in parte, e
 * l'esito dipende da dettagli di timing difficili da rendere deterministici.
 *
 * Qui verifichiamo invece — deterministicamente, senza DOM/React — che la
 * ESATTA configurazione di estensioni usata da CommentEditor
 * (commentEditorExtensions, StarterKit + Placeholder + Mention) produca
 * l'HTML atteso per un nodo mention, usando `generateHTML` (stesso approccio
 * server-side già in produzione nel sidecar, src/lib/collab/render.ts). Se lo
 * schema o gli attributi renderizzati dal nodo mention regredissero, questo
 * test lo scopre senza bisogno di un browser reale.
 */
describe("commentEditorExtensions", () => {
  it("un nodo mention produce lo span data-type/data-id/data-label atteso", () => {
    const json = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Ciao " },
            { type: "mention", attrs: { id: "u1", label: "Mario Rossi" } },
          ],
        },
      ],
    };

    const html = generateHTML(json, commentEditorExtensions("Scrivi un commento…"));

    expect(html).toContain('data-type="mention"');
    expect(html).toContain('data-id="u1"');
    expect(html).toContain('data-label="Mario Rossi"');
    expect(html).toContain("@Mario Rossi");
  });

  it("l'id della mention sopravvive al round-trip extractMentionIds (parità col parser di src/lib/mentions.ts)", async () => {
    const { extractMentionIds } = await import("@/lib/mentions");
    const json = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "mention", attrs: { id: "u42", label: "Anna" } }],
        },
      ],
    };

    const html = generateHTML(json, commentEditorExtensions("Scrivi un commento…"));

    expect(extractMentionIds(html)).toEqual(["u42"]);
  });

  it("testo semplice senza mention produce solo il paragrafo", () => {
    const json = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Solo testo" }] }],
    };

    const html = generateHTML(json, commentEditorExtensions("Scrivi un commento…"));

    expect(html).toBe("<p>Solo testo</p>");
  });
});
