import { describe, expect, it } from "vitest";
import { sanitizeOptionalQuoteHtml, sanitizeQuoteHtml } from "./quote.sanitize";

/**
 * Confine di sanitizzazione del documento preventivo. Non si prova
 * `sanitize-html` (è una libreria): si provano la nostra allowlist e la regola
 * dei campi opzionali, che decide cosa finisce sul database.
 */

describe("sanitizeQuoteHtml", () => {
  it("tiene la formattazione dell'editor e butta il resto", () => {
    expect(
      sanitizeQuoteHtml(
        "<p>Ciao <strong>mondo</strong></p><script>alert(1)</script>",
      ),
    ).toBe("<p>Ciao <strong>mondo</strong></p>");
  });
});

/**
 * F-02: il documento è autoportante e il sidecar che lo stampa non ha rete
 * (services/pdf/browser.ts), quindi un `src` remoto in colonna sarebbe solo un
 * SSRF cieco in attesa. Qui si prova che non ci arriva.
 */
describe("sanitizeQuoteHtml: sorgenti delle immagini", () => {
  it.each([
    ["URL esterno", "https://evil.example/pixel.png"],
    ["host della rete interna", "http://postgres:5432/probe"],
    ["URL protocol-relative", "//evil.example/pixel.png"],
    ["data-URI che non è un'immagine", "data:text/html;base64,PHNjcmlwdD4="],
  ])("%s: l'immagine sparisce dal documento", (_caso, src) => {
    expect(sanitizeQuoteHtml(`<p>prima<img src="${src}" alt="x" />dopo</p>`)).toBe(
      "<p>primadopo</p>",
    );
  });

  it.each([
    ["immagine incorporata", "data:image/png;base64,iVBORw0KGgo="],
    ["allegato servito dall'app", "/api/v1/attachments/att1/preview"],
  ])("%s: conservata con il suo src", (_caso, src) => {
    expect(sanitizeQuoteHtml(`<p><img src="${src}" alt="Logo" /></p>`)).toBe(
      `<p><img src="${src}" alt="Logo" /></p>`,
    );
  });
});

describe("sanitizeOptionalQuoteHtml", () => {
  it.each([
    ["undefined: campo non toccato", undefined, undefined],
    ["null: campo azzerato", null, null],
    // Una stringa vuota farebbe stampare al template una sezione senza testo.
    ["contenuto che si svuota: null, non stringa vuota", "<script>alert(1)</script>", null],
  ])("%s", (_caso, input, atteso) => {
    expect(sanitizeOptionalQuoteHtml(input)).toBe(atteso);
  });
});
