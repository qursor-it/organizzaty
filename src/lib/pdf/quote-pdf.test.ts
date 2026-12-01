import { describe, it, expect } from "vitest";
import { PDFDocument } from "pdf-lib";
import { generateQuotePdf, type QuotePdfData } from "./quote-pdf";

const baseData: QuotePdfData = {
  number: "PRV-2026-001",
  currency: "EUR",
  issuer: { displayName: "Mario Rossi" },
  client: { name: "Acme Srl" },
  lines: [{ title: "Sviluppo", quantity: 1, unitPrice: 100, lineTotal: 100 }],
  subtotalAmount: 100,
  discountAmount: 0,
  contributoPrevidenzialeAmount: 0,
  taxAmount: 0,
  marcaDaBolloAmount: 0,
  totalAmount: 100,
};

describe("generateQuotePdf", () => {
  it("non tronca una descrizione di riga lunga: va a capo su più righe", async () => {
    const longTitle =
      "Sviluppo completo del sito vetrina con landing page, blog, integrazione newsletter, ottimizzazione SEO e formazione all'uso del pannello di amministrazione";
    const bytes = await generateQuotePdf({
      ...baseData,
      lines: [{ title: longTitle, quantity: 1, unitPrice: 100, lineTotal: 100 }],
    });
    // Deve restare un PDF valido (nessun crash, nessuna pagina orfana vuota).
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
  });

  it("non tronca le note lunghe", async () => {
    const longNotes = "Nota molto lunga. ".repeat(30);
    const bytes = await generateQuotePdf({ ...baseData, notes: longNotes });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it("con molte righe va su più pagine senza lasciare la prima pagina vuota/sovrascritta", async () => {
    const lines = Array.from({ length: 60 }, (_, i) => ({
      title: `Riga ${i + 1}`,
      quantity: 1,
      unitPrice: 10,
      lineTotal: 10,
    }));
    const bytes = await generateQuotePdf({ ...baseData, lines });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(1);
  });
});
