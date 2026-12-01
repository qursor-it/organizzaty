// @vitest-environment node
// Ambiente node (non jsdom): render.ts gira nel sidecar Node puro, quindi il
// test deve esercitare quel runtime. Con jsdom un import browser-only di
// @tiptap/html passerebbe qui ma esploderebbe in produzione ("generateJSON can
// only be used in a browser environment") — usiamo @tiptap/html/server proprio
// per questo, e questo pragma fa fallire il test se si torna alla variante browser.
import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import { seedYDocFromContent, ydocToHtml } from "./render";

describe("seedYDocFromContent + ydocToHtml (round-trip)", () => {
  it("semina HTML e lo riproietta preservando testo e grassetto", () => {
    const ydoc = new Y.Doc();
    seedYDocFromContent(ydoc, "<p>ciao <strong>mondo</strong></p>");

    const html = ydocToHtml(ydoc);
    expect(html).toContain("ciao");
    expect(html).toMatch(/<strong>mondo<\/strong>/);
  });

  it("semina markdown/testo semplice come paragrafi", () => {
    const ydoc = new Y.Doc();
    seedYDocFromContent(ydoc, "Prima riga\n\nSeconda riga");

    const html = ydocToHtml(ydoc);
    expect(html).toContain("Prima riga");
    expect(html).toContain("Seconda riga");
    expect(html.match(/<p>/g)?.length).toBe(2);
  });

  it("semina markdown strutturato in nodi veri (regressione: prima paragrafi piatti)", () => {
    const ydoc = new Y.Doc();
    seedYDocFromContent(ydoc, "# Titolo\n\n- voce");

    const html = ydocToHtml(ydoc);
    expect(html).toMatch(/<h1>Titolo<\/h1>/);
    expect(html).toContain("<ul>");
  });

  it("semina una tabella HTML e la riproietta con righe e celle", () => {
    const ydoc = new Y.Doc();
    seedYDocFromContent(
      ydoc,
      "<table><thead><tr><th>Voce</th><th>Ore</th></tr></thead><tbody><tr><td>Design</td><td>4</td></tr></tbody></table>",
    );

    const html = ydocToHtml(ydoc);
    expect(html).toMatch(/<th[^>]*><p>Voce<\/p><\/th>/);
    expect(html).toMatch(/<td[^>]*><p>4<\/p><\/td>/);
    expect(html.match(/<tr>/g)?.length).toBe(2);
  });

  it("semina una checklist già sanitizzata (senza <input>) e ne conserva lo stato", () => {
    const ydoc = new Y.Doc();
    seedYDocFromContent(
      ydoc,
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><span></span></label><div><p>Fatto</p></div></li><li data-type="taskItem" data-checked="false"><label><span></span></label><div><p>Da fare</p></div></li></ul>',
    );

    const html = ydocToHtml(ydoc);
    expect(html).toMatch(/data-checked="true"[\s\S]*Fatto/);
    expect(html).toMatch(/data-checked="false"[\s\S]*Da fare/);
  });

  it("semina un toggle e lo riproietta con titolo e contenuto", () => {
    const ydoc = new Y.Doc();
    const toggle =
      '<details><summary>Titolo</summary><div data-type="detailsContent"><p>Corpo</p></div></details>';
    seedYDocFromContent(ydoc, toggle);

    expect(ydocToHtml(ydoc)).toContain(toggle);
  });

  it("semina un callout e ne conserva la variante", () => {
    const ydoc = new Y.Doc();
    seedYDocFromContent(ydoc, '<div data-type="callout" data-variant="success"><p>Fatto</p></div>');

    expect(ydocToHtml(ydoc)).toMatch(/<div[^>]*data-variant="success"[^>]*><p>Fatto<\/p><\/div>/);
  });

  it("contenuto vuoto produce un documento valido (paragrafo vuoto)", () => {
    const ydoc = new Y.Doc();
    seedYDocFromContent(ydoc, "");

    expect(() => ydocToHtml(ydoc)).not.toThrow();
  });
});
