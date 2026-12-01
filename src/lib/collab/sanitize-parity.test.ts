// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import sanitizeHtml from "sanitize-html";
import DOMPurify from "isomorphic-dompurify";
// @tiptap/html/server gira in Node puro (vedi render.ts): `process` resta il
// vero processo Node anche sotto l'ambiente jsdom di questo file (jsdom
// simula solo window/document, non sostituisce il runtime), quindi
// `generateHTML` funziona qui esattamente come nel sidecar.
import { generateHTML } from "@tiptap/html/server";
import { collabExtensions } from "./extensions";
import { ALLOWED_ATTR, ALLOWED_SCHEMES, ALLOWED_TAGS } from "./sanitize-config";

/**
 * Guardia anti-drift: `sanitize-config.ts` è la fonte unica per DUE
 * sanitizzatori indipendenti — `sanitize-html` lato sidecar
 * (services/collab/hooks.ts, Node) e DOMPurify lato client
 * (src/components/editor/sanitize-rich-html.ts, usato da rich-content.tsx e
 * dall'anteprima del preventivo). Un HTML con un
 * nodo mention deve sopravvivere IDENTICO (stessi data-*) a entrambi, e uno
 * stesso attacco deve essere neutralizzato da entrambi — altrimenti
 * l'allowlist condivisa è divergente in pratica anche se il file sorgente è
 * unico.
 *
 * Le opzioni qui replicano ESATTAMENTE quelle costruite dai due consumatori
 * reali (stessa forma, stesse costanti importate) invece di importare i
 * moduli stessi: hooks.ts trascina Prisma/Hocuspocus (sidecar, fuori dal
 * grafo dell'app Next), mentre il sanitizzatore client è già coperto dai
 * test dedicati di rich-content.tsx. Qui il punto è la fedeltà alla stessa fonte di verità,
 * non l'esecuzione dei moduli che la consumano.
 */

// Vedi services/collab/hooks.ts (SANITIZE_OPTIONS).
const sidecarOptions: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: ALLOWED_ATTR,
  allowedSchemes: ALLOWED_SCHEMES,
};

// Vedi src/components/editor/sanitize-rich-html.ts (FLAT_ALLOWED_ATTR /
// ALLOWED_URI_REGEXP / sanitizeRichHtml()).
const FLAT_ALLOWED_ATTR = Array.from(new Set(Object.values(ALLOWED_ATTR).flat()));
const ALLOWED_URI_REGEXP = new RegExp(
  `^(?:(?:${ALLOWED_SCHEMES.join("|")}):|[^a-z]|[a-z+.\\-]+(?:[^a-z+.\\-:]|$))`,
  "i",
);

function sanitizeSidecar(html: string): string {
  return sanitizeHtml(html, sidecarOptions);
}

function sanitizeClient(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: FLAT_ALLOWED_ATTR,
    ALLOWED_URI_REGEXP,
  });
}

describe("parità sanitizer sidecar (sanitize-html) / client (DOMPurify)", () => {
  it("il nodo mention (span + data-type/data-id/data-label) sopravvive identico a entrambi", () => {
    const html =
      '<p>Ciao <span data-type="mention" data-id="u1" data-label="Mario Rossi">@Mario Rossi</span>!</p>';

    for (const out of [sanitizeSidecar(html), sanitizeClient(html)]) {
      expect(out).toContain('data-type="mention"');
      expect(out).toContain('data-id="u1"');
      expect(out).toContain('data-label="Mario Rossi"');
      expect(out).toContain("@Mario Rossi");
    }
  });

  it("onclick su uno span mention viene rimosso da entrambi", () => {
    const html = '<span data-type="mention" data-id="u1" onclick="alert(1)">@Mario</span>';

    for (const out of [sanitizeSidecar(html), sanitizeClient(html)]) {
      expect(out).not.toContain("onclick");
      expect(out).not.toContain("alert(1)");
      expect(out).toContain('data-type="mention"');
    }
  });

  it("<span data-type=\"mention\"><script>...</script></span> viene neutralizzato da entrambi", () => {
    const html = '<span data-type="mention" data-id="u1"><script>alert(1)</script>@Mario</span>';

    for (const out of [sanitizeSidecar(html), sanitizeClient(html)]) {
      expect(out).not.toContain("<script");
      expect(out).not.toContain("alert(1)");
    }
  });

  it("un <img> è ammesso ma onerror viene rimosso da entrambi, mention a fianco intatta", () => {
    const html =
      '<img src=x onerror="alert(1)"><span data-type="mention" data-id="u1">@Mario</span>';

    for (const out of [sanitizeSidecar(html), sanitizeClient(html)]) {
      expect(out).toContain("<img");
      expect(out).not.toContain("onerror");
      expect(out).toContain('data-type="mention"');
    }
  });

  it("tag/attributi ordinari (strong, a[href]) restano coerenti tra i due", () => {
    const html = '<p><strong>bold</strong> <a href="https://example.com">link</a></p>';
    const sidecarOut = sanitizeSidecar(html);
    const clientOut = sanitizeClient(html);

    expect(sidecarOut).toContain("<strong>bold</strong>");
    expect(clientOut).toContain("<strong>bold</strong>");
    expect(sidecarOut).toContain('href="https://example.com"');
    expect(clientOut).toContain('href="https://example.com"');
  });

  it("uno schema href non ammesso (javascript:) è bloccato da entrambi", () => {
    const html = '<a href="javascript:alert(1)">link</a>';
    const sidecarOut = sanitizeSidecar(html);
    const clientOut = sanitizeClient(html);

    expect(sidecarOut).not.toContain("javascript:alert(1)");
    expect(clientOut).not.toContain("javascript:alert(1)");
  });

  it("un nodo mention prodotto DAVVERO da collabExtensions()+generateHTML (non scritto a mano) sopravvive identico a entrambi", () => {
    // Stessa pipeline del sidecar (render.ts::ydocToHtml): collabExtensions()
    // + generateHTML, non un frammento HTML digitato a mano — verifica che lo
    // schema condiviso (Fase 4) e l'allowlist restino coerenti end-to-end.
    const html = generateHTML(
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Ciao " },
              { type: "mention", attrs: { id: "u1", label: "Mario Rossi" } },
              { type: "text", text: "!" },
            ],
          },
        ],
      },
      collabExtensions(),
    );

    for (const out of [sanitizeSidecar(html), sanitizeClient(html)]) {
      expect(out).toContain('data-type="mention"');
      expect(out).toContain('data-id="u1"');
      expect(out).toContain('data-label="Mario Rossi"');
      expect(out).toContain("@Mario Rossi");
    }
  });

  it("una tabella prodotta da collabExtensions()+generateHTML sopravvive a entrambi, stile inline escluso", () => {
    const cell = (type: string, text: string, attrs?: Record<string, unknown>) => ({
      type,
      attrs,
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    });
    const html = generateHTML(
      {
        type: "doc",
        content: [
          {
            type: "table",
            content: [
              { type: "tableRow", content: [cell("tableHeader", "Voce"), cell("tableHeader", "Importo")] },
              { type: "tableRow", content: [cell("tableCell", "Sviluppo", { colspan: 2 })] },
            ],
          },
        ],
      },
      collabExtensions(),
    );

    const sidecarOut = sanitizeSidecar(html);
    // Unica differenza ammessa: sanitize-html serializza i void come `<col />`.
    expect(sanitizeClient(html)).toBe(sidecarOut.replaceAll("<col />", "<col>"));
    expect(sidecarOut).toMatch(/<table>[\s\S]*<th[^>]*><p>Voce<\/p><\/th>/);
    expect(sidecarOut).toContain('<td colspan="2"');
    expect(sidecarOut).not.toContain("style=");
  });

  it("una checklist prodotta da collabExtensions()+generateHTML perde l'<input> ma non lo stato", () => {
    const item = (checked: boolean, text: string) => ({
      type: "taskItem",
      attrs: { checked },
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    });
    const html = generateHTML(
      { type: "doc", content: [{ type: "taskList", content: [item(true, "Fatto"), item(false, "Da fare")] }] },
      collabExtensions(),
    );
    expect(html).toContain("<input");

    const sidecarOut = sanitizeSidecar(html);
    expect(sanitizeClient(html)).toBe(sidecarOut);
    expect(sidecarOut).not.toContain("<input");
    expect(sidecarOut).toContain('<ul data-type="taskList">');
    expect(sidecarOut.match(/data-type="taskItem"/g)).toHaveLength(2);
    expect(sidecarOut).toMatch(/<li[^>]*data-checked="true"[^>]*>[\s\S]*?Fatto/);
    expect(sidecarOut).toMatch(/<li[^>]*data-checked="false"[^>]*>[\s\S]*?Da fare/);
  });

  it("un toggle prodotto da collabExtensions()+generateHTML sopravvive identico a entrambi", () => {
    const html = generateHTML(
      {
        type: "doc",
        content: [
          {
            type: "details",
            content: [
              { type: "detailsSummary", content: [{ type: "text", text: "Titolo" }] },
              { type: "detailsContent", content: [{ type: "paragraph", content: [{ type: "text", text: "Corpo" }] }] },
            ],
          },
        ],
      },
      collabExtensions(),
    );

    const sidecarOut = sanitizeSidecar(html);
    expect(sanitizeClient(html)).toBe(sidecarOut);
    expect(sidecarOut).toBe(html);
    expect(sidecarOut).toContain('<details><summary>Titolo</summary><div data-type="detailsContent"><p>Corpo</p></div></details>');
  });

  it("un callout prodotto da collabExtensions()+generateHTML sopravvive identico a entrambi", () => {
    const html = generateHTML(
      {
        type: "doc",
        content: [
          {
            type: "callout",
            attrs: { variant: "warning" },
            content: [{ type: "paragraph", content: [{ type: "text", text: "Attenzione" }] }],
          },
        ],
      },
      collabExtensions(),
    );

    const sidecarOut = sanitizeSidecar(html);
    expect(sanitizeClient(html)).toBe(sidecarOut);
    expect(sidecarOut).toBe(html);
    expect(sidecarOut).toContain('data-variant="warning"');
  });

  it("il testo evidenziato (<mark>) sopravvive identico a entrambi", () => {
    const html = generateHTML(
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "importante", marks: [{ type: "highlight" }] }],
          },
        ],
      },
      collabExtensions(),
    );

    expect(html).toBe("<p><mark>importante</mark></p>");
    expect(sanitizeSidecar(html)).toBe(html);
    expect(sanitizeClient(html)).toBe(html);
  });

  it("un <input> iniettato (es. finto campo password) viene tolto da entrambi", () => {
    const html = '<p>Accedi</p><label><input type="password" name="pw"></label>';
    for (const out of [sanitizeSidecar(html), sanitizeClient(html)]) {
      expect(out).not.toContain("<input");
      expect(out).toContain("Accedi");
    }
  });
});
