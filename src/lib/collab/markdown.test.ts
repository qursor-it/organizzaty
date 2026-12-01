// @vitest-environment node
// Come render.test.ts: markdown.ts usa @tiptap/html/server e gira in Node
// puro (doc-import, sidecar) — il pragma fa fallire il test se si tornasse
// alla variante browser-only.
import { describe, expect, it } from "vitest";
import { generateHTML, generateJSON } from "@tiptap/html/server";
import sanitizeHtml from "sanitize-html";
import { collabExtensions } from "./extensions";
import { markdownToHtml, unsupportedMarkdownFeatures } from "./markdown";
import { ALLOWED_ATTR, ALLOWED_SCHEMES, ALLOWED_TAGS } from "./sanitize-config";

describe("markdownToHtml", () => {
  // Non si testa marked: si testa che il round-trip nello schema TipTap
  // condiviso non mangi le classi strutturali del markdown.
  it.each([
    ["heading", "## Titolo", /<h2>Titolo<\/h2>/],
    ["lista puntata", "- uno\n- due", /<ul>[\s\S]*<li>[\s\S]*uno[\s\S]*<\/ul>/],
    ["lista numerata", "1. uno\n2. due", /<ol>[\s\S]*<li>[\s\S]*due[\s\S]*<\/ol>/],
    ["grassetto", "testo **forte**", /<strong>forte<\/strong>/],
    ["link", "[qui](https://example.com)", /<a[^>]*href="https:\/\/example\.com"[^>]*>qui<\/a>/],
    ["code block", "```\nconst x = 1;\n```", /<pre><code[^>]*>const x = 1;/],
    ["blockquote", "> citazione", /<blockquote>[\s\S]*citazione/],
    ["tabella", "| a | b |\n|---|---|\n| 1 | 2 |", /<table>[\s\S]*<th[^>]*><p>a<\/p>[\s\S]*<td[^>]*><p>2<\/p><\/td>/],
    [
      "checklist",
      "- [x] fatto\n- [ ] da fare",
      /<ul data-type="taskList">[\s\S]*data-checked="true"[\s\S]*fatto[\s\S]*data-checked="false"[\s\S]*da fare/,
    ],
    ["alert GitHub come callout", "> [!WARNING]\n> Occhio ai costi", /<div[^>]*data-variant="warning"[^>]*><p>Occhio ai costi<\/p><\/div>/],
    ["alert con una lista: resta citazione", "> [!NOTE]\n> - uno", /<blockquote>/],
  ])("preserva %s", (_label, md, expected) => {
    expect(markdownToHtml(md)).toMatch(expected);
  });

  it("neutralizza script e schemi URL pericolosi", () => {
    const html = markdownToHtml(
      '<script>alert(1)</script>testo <a href="javascript:alert(2)">click</a>',
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain('href="javascript');
    expect(html).toContain("testo");
  });

  // Il markdown non ha sintassi per le menzioni: un nodo mention in un input
  // markdown è iniettato, e `extractMentionIds` lo trasformerebbe in una
  // notifica "ti ha menzionato" verso chiunque — da un documento importato.
  it("una menzione iniettata perde l'aggancio ma non il testo", () => {
    const html = markdownToHtml(
      '<span data-type="mention" data-id="vittima" data-label="Boss">@Boss</span> ciao',
    );
    expect(html).not.toContain("data-id");
    expect(html).not.toContain("data-type");
    expect(html).toContain("@Boss");
  });

  it("e' un punto fisso della proiezione del sidecar (nessuna differenza fittizia al re-import)", () => {
    // Stessa trasformazione del write-back collaborativo: ydocToHtml e' un
    // generateHTML, e hooks.ts la chiude con sanitizeHtml. Se markdownToHtml
    // non fosse un punto fisso di questa composizione, ogni run del doc-import
    // vedrebbe la descrizione "cambiata" senza che nessuno l'abbia toccata.
    const md =
      "# T\n\nCon [link](https://example.com) e **bold**\n\n---\n\n- a\n\n| x | y |\n|---|---|\n| 1 | 2 |\n\n- [x] fatto\n  - [ ] annidato";
    const h1 = markdownToHtml(md);
    const reprojected = sanitizeHtml(
      generateHTML(generateJSON(h1, collabExtensions()), collabExtensions()),
      { allowedTags: ALLOWED_TAGS, allowedAttributes: ALLOWED_ATTR, allowedSchemes: ALLOWED_SCHEMES },
    );
    expect(reprojected).toBe(h1);
  });

  it("input vuoto produce un paragrafo vuoto, mai un doc senza nodi", () => {
    expect(markdownToHtml("")).toBe("<p></p>");
  });
});

describe("unsupportedMarkdownFeatures", () => {
  it.each([
    ["immagine", "![logo](https://x/l.png)", /immagini/],
    ["checklist mista a voci semplici", "- [ ] cosa da fare\n- voce semplice", /caselle/],
  ])("segnala %s", (_label, md, expected) => {
    expect(unsupportedMarkdownFeatures(md).join(" ")).toMatch(expected);
  });

  it("non segnala nulla dentro i code fence e su markdown ordinario", () => {
    const md = "# Titolo\n\n```\n| a | b |\n![img](x)\n```\n\n- lista";
    expect(unsupportedMarkdownFeatures(md)).toEqual([]);
  });
});
