import { describe, it, expect } from "vitest";
import {
  QUOTE_TEMPLATE_LEGACY,
  QUOTE_TEMPLATE_STANDARD_V1,
  type QuoteDocumentSnapshot,
  type QuoteWithLines,
} from "@/modules/quotes/quote.types";
import { buildDocumentCss } from "./document-css";
import { quoteDocFontSources } from "./fonts";
import { renderQuoteDocumentHtml, renderQuoteDocumentPage } from "./render";
import {
  QUOTE_DOC_TEMPLATE_STANDARD_V1,
  QUOTE_DOC_TEMPLATES,
  resolveQuoteDocTemplate,
} from "./templates";
import type {
  QuoteDocSourceLine,
  QuoteDocSourceQuote,
  QuoteDocumentInput,
} from "./types";
import {
  buildQuoteDocumentViewModel,
  buildViewModelFromSnapshot,
  QUOTE_DOC_SECTION_LABELS,
} from "./view-model";

/** Spazio unificatore prodotto da formatMoney fra simbolo e cifre. */
const NBSP = " ";

function line(over: Partial<QuoteDocSourceLine> = {}): QuoteDocSourceLine {
  return {
    position: 0,
    title: "Analisi",
    subtitle: null,
    deliverable: null,
    descriptionHtml: null,
    effortDays: null,
    lineTotal: 1000,
    ...over,
  };
}

function sourceQuote(over: Partial<QuoteDocSourceQuote> = {}): QuoteDocSourceQuote {
  return {
    number: "PRV-2026-001",
    title: "Portale clienti",
    subtitle: "Proposta di sviluppo",
    subject: "Area riservata e fatturazione",
    introHtml: null,
    currency: "EUR",
    issueDate: new Date("2026-03-12T10:00:00.000Z"),
    validUntil: new Date("2026-04-11T10:00:00.000Z"),
    subtotalAmount: 9000,
    discountAmount: 0,
    taxRate: 22,
    taxAmount: 1980,
    marcaDaBolloApplied: false,
    marcaDaBolloAmount: 0,
    totalAmount: 10980,
    templateId: QUOTE_DOC_TEMPLATE_STANDARD_V1,
    timelineItems: [],
    sectionsConfig: [],
    lines: [],
    clauses: [],
    ...over,
  };
}

function input(over: Partial<QuoteDocumentInput> = {}): QuoteDocumentInput {
  return {
    quote: sourceQuote(),
    client: { name: "Acme SRL" },
    brand: { name: "qursor", logoUrl: null, website: "qursor.it" },
    ...over,
  };
}

function vmOf(quote: Partial<QuoteDocSourceQuote>, rest: Partial<QuoteDocumentInput> = {}) {
  return buildQuoteDocumentViewModel(
    input({ quote: sourceQuote(quote), ...rest }),
  );
}

describe("buildQuoteDocumentViewModel", () => {
  it("mappa le fasi in ordine di posizione con importo e giornate formattati", () => {
    const vm = vmOf({
      lines: [
        line({ position: 1, title: "Sviluppo", lineTotal: 7500, effortDays: 12 }),
        line({
          position: 0,
          title: "Analisi",
          subtitle: "Discovery",
          deliverable: "Documento di analisi",
          descriptionHtml: "<p>Interviste</p>",
          lineTotal: 1500,
          effortDays: 3,
        }),
      ],
    });

    expect(vm.phases.map((p) => p.title)).toEqual(["Analisi", "Sviluppo"]);
    expect(vm.phases[0]).toMatchObject({
      subtitle: "Discovery",
      deliverable: "Documento di analisi",
      descriptionHtml: "<p>Interviste</p>",
      amount: 1500,
      amountLabel: `€${NBSP}1.500,00`,
      effortDaysLabel: "3 giornate",
    });
    // Il riepilogo economico riusa le stesse etichette delle fasi.
    expect(vm.summary.rows).toEqual([
      { label: "Analisi", amountLabel: `€${NBSP}1.500,00` },
      { label: "Sviluppo", amountLabel: `€${NBSP}7.500,00` },
    ]);
  });

  it("formatta i totali in euro, sconto col segno e aliquota leggibile", () => {
    const vm = vmOf({
      lines: [line({ lineTotal: 9000 })],
      subtotalAmount: 9000,
      discountAmount: 500,
      taxRate: 22,
      taxAmount: 1870,
      marcaDaBolloApplied: true,
      marcaDaBolloAmount: 2,
      totalAmount: 10372,
    });

    expect(vm.summary).toMatchObject({
      subtotalLabel: `€${NBSP}9.000,00`,
      discountLabel: `-€${NBSP}500,00`,
      taxRateLabel: "22%",
      taxLabel: `€${NBSP}1.870,00`,
      marcaDaBolloLabel: `€${NBSP}2,00`,
      totalLabel: `€${NBSP}10.372,00`,
    });
  });

  it("in regime forfettario (aliquota 0) IVA e sconto non hanno etichetta", () => {
    const vm = vmOf({
      lines: [line()],
      taxRate: 0,
      taxAmount: 0,
      discountAmount: 0,
    });
    expect(vm.summary.taxLabel).toBeNull();
    expect(vm.summary.taxRateLabel).toBeNull();
    expect(vm.summary.discountLabel).toBeNull();
  });

  it.each([
    ["Date UTC serale, resa nel fuso di Roma", new Date("2026-03-12T23:30:00.000Z"), "13 marzo 2026"],
    ["stringa del campo data dell'editor", "2026-03-12", "12 marzo 2026"],
    ["data assente", null, null],
    ["data corrotta", "non-una-data", null],
  ])("formattazione della data: %s", (_caso, value, atteso) => {
    expect(vmOf({ issueDate: value }).header.issueDate).toBe(atteso);
  });

  it.each([
    ["nessuna fase dichiara giornate", [line(), line({ position: 1 })], null],
    ["una sola fase le dichiara", [line({ effortDays: 3 }), line({ position: 1 })], "3 giornate"],
    ["somma delle fasi che le dichiarano", [line({ effortDays: 3 }), line({ position: 1, effortDays: 9 })], "12 giornate"],
    ["singolare", [line({ effortDays: 1 })], "1 giornata"],
    ["frazione di giornata", [line({ effortDays: 0.5 })], "0,5 giornate"],
  ])("totale giornate: %s", (_caso, lines, atteso) => {
    expect(vmOf({ lines }).summary.totalDaysLabel).toBe(atteso);
  });

  it("tiene solo le sezioni attive e piene, ordinate per posizione", () => {
    const vm = vmOf({
      sectionsConfig: [
        { key: "note_finali", enabled: true, position: 2, contentHtml: "<p>Note</p>" },
        { key: "garanzia", enabled: false, position: 0, contentHtml: "<p>Mai</p>" },
        { key: "perimetro_escluso", enabled: true, position: 1, contentHtml: "<p>Fuori</p>" },
        { key: "fase_successiva", enabled: true, position: 0 },
      ],
    });

    expect(vm.sections).toEqual([
      { key: "perimetro_escluso", label: "Perimetro escluso", contentHtml: "<p>Fuori</p>" },
      { key: "note_finali", label: "Note finali", contentHtml: "<p>Note</p>" },
    ]);
  });

  it.each([
    ["col titolo scritto dall'utente", "Tecnologie", [{ key: "custom-abc", label: "Tecnologie", contentHtml: "<p>Next.js</p>" }]],
    ["senza titolo resta fuori", "", []],
  ])("sezione personalizzata %s", (_caso, title, atteso) => {
    const vm = vmOf({
      sectionsConfig: [
        { key: "custom-abc", title, enabled: true, position: 0, contentHtml: "<p>Next.js</p>" },
      ],
    });
    expect(vm.sections).toEqual(atteso);
  });

  it("ordina le clausole per posizione", () => {
    const vm = vmOf({
      clauses: [
        { position: 1, title: "Pagamenti", bodyHtml: "<p>30 giorni</p>" },
        { position: 0, title: "Riservatezza", bodyHtml: "<p>NDA</p>" },
      ],
    });
    expect(vm.clauses.map((c) => c.title)).toEqual(["Riservatezza", "Pagamenti"]);
  });

  it("compone indirizzo e identificativi fiscali del cliente", () => {
    const vm = vmOf(
      {},
      {
        client: {
          name: "Acme SRL",
          addressLine1: "Via Roma 1",
          city: "Milano",
          postalCode: "20100",
          province: "MI",
          country: "IT",
          vatNumber: "IT01234567890",
          taxCode: "IT01234567890",
        },
      },
    );
    // "IT" è implicito e non si stampa; il codice fiscale che ripete la
    // partita IVA nemmeno.
    expect(vm.client.addressLines).toEqual([
      "Via Roma 1",
      "20100 Milano (MI)",
      "P. IVA IT01234567890",
    ]);
  });

  it("senza cliente selezionato l'intestazione resta vuota", () => {
    const vm = vmOf({}, { client: null });
    expect(vm.client).toEqual({ name: "", addressLines: [], logoUrl: null });
  });
});

describe("renderQuoteDocumentHtml", () => {
  it.each([
    ["con la firma caricata", { name: "Gianmarco", signatureUrl: "/api/v1/users/u1/signature?v=a" }, true, true],
    ["senza firma: riga da firmare a mano", { name: "Gianmarco", signatureUrl: null }, true, false],
    ["snapshot senza emittente: niente spazio firme", null, false, false],
  ])("spazio firme %s", (_caso, issuer, conBlocco, conFirma) => {
    const html = renderQuoteDocumentHtml(vmOf({}, { issuer }));
    expect(html.includes("qdoc-signatures")).toBe(conBlocco);
    expect(html.includes('src="/api/v1/users/u1/signature?v=a"')).toBe(conFirma);
  });

  it("escapa il testo semplice interpolato", () => {
    const html = renderQuoteDocumentHtml(
      vmOf({ title: "<script>alert(1)</script>", subject: 'Virgolette "e" apici' }),
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Virgolette &quot;e&quot; apici");
  });

  it("inserisce il rich-text già sanitizzato senza toccarlo", () => {
    const html = renderQuoteDocumentHtml(
      vmOf({ introHtml: "<p>Ciao <strong>Acme</strong></p>" }),
    );
    expect(html).toContain("<p>Ciao <strong>Acme</strong></p>");
  });

  it("stampa i toggle aperti: chiusi resterebbe solo il titolo", () => {
    const html = renderQuoteDocumentHtml(
      vmOf({ introHtml: '<details><summary>Dettagli</summary><div data-type="detailsContent"><p>Corpo</p></div></details>' }),
    );
    expect(html).toContain("<details open><summary>Dettagli</summary>");
  });

  it("rende fasi, riepilogo, tempistiche e clausole", () => {
    const html = renderQuoteDocumentHtml(
      vmOf({
        lines: [line({ title: "Analisi", deliverable: "Documento", effortDays: 3, lineTotal: 1500 })],
        timelineItems: [{ label: "Kick-off", period: "Settimana 1" }],
        clauses: [{ position: 0, title: "Pagamenti", bodyHtml: "<p>30 giorni</p>" }],
      }),
    );

    expect(html).toContain("Fasi di lavoro");
    expect(html).toContain("Analisi");
    expect(html).toContain("Documento");
    expect(html).toContain("3 giornate");
    expect(html).toContain("Riepilogo economico");
    expect(html).toContain("Tempistiche");
    expect(html).toContain("Kick-off");
    expect(html).toContain("Settimana 1");
    expect(html).toContain("Condizioni");
    expect(html).toContain("<p>30 giorni</p>");
  });

  it("non produce titoli di blocco orfani quando non c'è contenuto", () => {
    const html = renderQuoteDocumentHtml(vmOf({ introHtml: null }));
    for (const titolo of [
      "Fasi di lavoro",
      "Riepilogo economico",
      "Tempistiche",
      "Condizioni",
    ]) {
      expect(html).not.toContain(titolo);
    }
    // La testata resta: numero e validità sono sempre parte del documento.
    expect(html).toContain("PRV-2026-001");
  });

  it("dispone i blocchi nell'ordine dichiarato dal template", () => {
    const html = renderQuoteDocumentHtml(
      vmOf({
        introHtml: "<p>Intro</p>",
        lines: [line()],
        timelineItems: [{ label: "Kick-off", period: "Settimana 1" }],
        clauses: [{ position: 0, title: "Pagamenti", bodyHtml: "<p>30 giorni</p>" }],
      }),
    );
    const ordine = ["<p>Intro</p>", "Fasi di lavoro", "Riepilogo economico", "Tempistiche", "Condizioni"]
      .map((needle) => html.indexOf(needle));
    expect(ordine).toEqual([...ordine].sort((a, b) => a - b));
    expect(ordine.every((i) => i >= 0)).toBe(true);
  });

  // La stampa incorpora i loghi (il sidecar non ha rete): il data-URI
  // immagine è l'unica eccezione al divieto di `data:`, e deve restare tale.
  it.each([
    ["immagine base64", "data:image/png;base64,AAAA", true],
    ["documento HTML", "data:text/html;base64,AAAA", false],
    ["immagine non base64", "data:image/svg+xml,<svg onload=alert(1)>", false],
  ])("logo data-URI (%s): ammesso=%s", (_caso, url, ammesso) => {
    const html = renderQuoteDocumentHtml(
      buildQuoteDocumentViewModel(input({ brand: { name: "qursor", logoUrl: url } })),
    );
    expect(html.includes(`src="${url}"`)).toBe(ammesso);
  });

  it("scarta un logo con schema pericoloso", () => {
    const html = renderQuoteDocumentHtml(
      buildQuoteDocumentViewModel(
        input({ brand: { name: "qursor", logoUrl: "javascript:alert(1)" } }),
      ),
    );
    expect(html).not.toContain("javascript:");
    expect(html).toContain('src=""');
  });

  it("mette il logo del cliente in testata, col nome come testo alternativo", () => {
    const html = renderQuoteDocumentHtml(
      vmOf(
        {},
        {
          client: {
            name: 'Brand "Art"',
            logoUrl: "/api/v1/attachments/att1/preview",
          },
        },
      ),
    );
    expect(html).toContain(
      '<img class="qdoc-client-logo" src="/api/v1/attachments/att1/preview" alt="Brand &quot;Art&quot;" />',
    );
  });

  it("cliente senza logo: nessuna immagine, nessun segnaposto", () => {
    const html = renderQuoteDocumentHtml(vmOf({}, { client: { name: "Acme SRL" } }));
    expect(html).not.toContain("qdoc-client-logo");
  });

  it("scarta anche il logo del cliente con schema pericoloso", () => {
    const html = renderQuoteDocumentHtml(
      vmOf({}, { client: { name: "Acme SRL", logoUrl: "javascript:alert(1)" } }),
    );
    expect(html).not.toContain("javascript:");
    expect(html).toContain('class="qdoc-client-logo" src=""');
  });

  it("in testata il cliente sta a sinistra e l'emittente a destra", () => {
    const html = renderQuoteDocumentHtml(
      vmOf(
        {},
        {
          client: { name: "Acme SRL", logoUrl: "/api/v1/attachments/att1/preview" },
          brand: { name: "qursor", logoUrl: "/logo-icon.svg", website: "qursor.it" },
        },
      ),
    );
    expect(html.indexOf("qdoc-client-logo")).toBeLessThan(
      html.indexOf("qdoc-brand-logo"),
    );
  });
});

describe("renderQuoteDocumentPage", () => {
  it("produce un documento autoportante col CSS incorporato", () => {
    const css = buildDocumentCss(quoteDocFontSources("source-serif-4"), "source-serif-4");
    const page = renderQuoteDocumentPage(vmOf({ lines: [line()] }), css);

    expect(page.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(page).toContain('<html lang="it">');
    expect(page).toContain("@page");
    expect(page).toContain("/fonts/quote-doc/source-serif-4-400.woff2");
    expect(page).toContain('font-family: "Source Serif 4", Georgia');
    expect(page).toContain('<div class="qdoc-page">');
    expect(page).toContain("PRV-2026-001");
  });
});

describe("buildViewModelFromSnapshot", () => {
  function snapshot(): QuoteDocumentSnapshot {
    return {
      templateId: QUOTE_TEMPLATE_STANDARD_V1,
      currency: "EUR",
      number: "PRV-2026-001",
      title: "Portale clienti",
      subtitle: null,
      subject: null,
      introHtml: "<p>Intro</p>",
      status: "draft",
      issueDate: "2026-03-12T10:00:00.000Z",
      validUntil: "2026-04-11T10:00:00.000Z",
      totals: {
        subtotalAmount: 1000,
        discountAmount: 0,
        taxRate: 22,
        taxAmount: 220,
        contributoPrevidenzialeRate: 0,
        contributoPrevidenzialeAmount: 0,
        marcaDaBolloApplied: false,
        marcaDaBolloAmount: 0,
        totalAmount: 1220,
      },
      lines: [
        {
          title: "Analisi",
          subtitle: null,
          deliverable: null,
          descriptionHtml: null,
          description: null,
          effortDays: 3,
          position: 0,
          quantity: 1,
          unitPrice: 1000,
          taxRate: 22,
          discountAmount: 0,
          lineTotal: 1000,
        },
      ],
      clauses: [],
      timelineItems: [{ label: "Kick-off", period: "Settimana 1" }],
      sections: [],
      client: {
        name: "Acme SRL",
        vatNumber: "IT123",
        taxCode: null,
        addressLine1: "Via Roma 1",
        addressLine2: null,
        city: "Milano",
        postalCode: "20100",
        province: "MI",
        country: "IT",
        logoAttachmentId: "att1",
      },
      brand: {
        name: "qursor",
        logoUrl: "/logo-icon.svg",
        website: "qursor.it",
        email: null,
        phone: null,
      },
    };
  }

  /**
   * È la promessa su cui poggia la rigenerazione del PDF di una versione:
   * stesso snapshot ⇒ stesso identico documento, byte per byte. Se qui
   * comparisse un `Date.now()`, un ordinamento instabile o una formattazione
   * dipendente dall'ambiente, questo test cadrebbe.
   */
  it("stesso snapshot, stesso HTML: il rendering è deterministico", () => {
    const uno = renderQuoteDocumentHtml(buildViewModelFromSnapshot(snapshot()));
    const due = renderQuoteDocumentHtml(buildViewModelFromSnapshot(snapshot()));
    expect(uno).toBe(due);
    expect(uno).toContain("PRV-2026-001");
  });

  it("i loghi sono quelli passati dal chiamante, non quelli dello snapshot", () => {
    const vm = buildViewModelFromSnapshot(snapshot(), {
      clientLogoSrc: "data:image/png;base64,AAAA",
    });
    const html = renderQuoteDocumentHtml(vm);
    // Il logo del cliente arriva risolto dall'esterno; il brand, non risolto,
    // degrada sul nome in testo invece di puntare a un file che in stampa non
    // sarebbe raggiungibile.
    expect(html).toContain('class="qdoc-client-logo" src="data:image/png;base64,AAAA"');
    expect(html).not.toContain("/logo-icon.svg");
    expect(html).toContain('class="qdoc-brand-name">qursor<');
  });
});

describe("template del documento", () => {
  it("l'id dello standard combacia con quello salvato su Quote.templateId", () => {
    expect(QUOTE_DOC_TEMPLATE_STANDARD_V1).toBe(QUOTE_TEMPLATE_STANDARD_V1);
    expect(QUOTE_DOC_TEMPLATES[QUOTE_DOC_TEMPLATE_STANDARD_V1].sectionOrder).toEqual([
      "intro",
      "phases",
      "economics",
      "timeline",
      "sections",
      "clauses",
    ]);
  });

  it("un templateId sconosciuto ripiega sullo standard", () => {
    expect(resolveQuoteDocTemplate(QUOTE_TEMPLATE_LEGACY).id).toBe(
      QUOTE_DOC_TEMPLATE_STANDARD_V1,
    );
  });
});

describe("etichette delle sezioni", () => {
  // Snapshot scritto a mano, non derivato dalla costante sotto test: se
  // qualcuno rinomina una chiave o un'etichetta, il test lo dice.
  it("copre le sei sezioni standard con le etichette italiane", () => {
    expect(QUOTE_DOC_SECTION_LABELS).toEqual({
      perimetro_escluso: "Perimetro escluso",
      fase_successiva: "Fase successiva",
      garanzia: "Garanzia",
      proprieta_software: "Proprietà del software",
      costi_terze_parti: "Costi di terze parti",
      note_finali: "Note finali",
    });
  });
});

describe("compatibilità col modulo preventivi", () => {
  // Verifica a compile-time: il record letto dal repository deve poter
  // alimentare il renderer senza adattatori. Se `QuoteWithLines` smette di
  // soddisfare la forma attesa, il tipo diventa `false` e `pnpm typecheck`
  // fallisce su questa riga.
  type RecordDelModuloUsabile = QuoteWithLines extends QuoteDocSourceQuote
    ? true
    : false;
  const usabile: RecordDelModuloUsabile = true;

  it("QuoteWithLines soddisfa la sorgente del view-model", () => {
    expect(usabile).toBe(true);
  });
});
