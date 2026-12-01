import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";

vi.mock("@/modules/quotes/quote.service");
vi.mock("@/modules/clients/client.service");
vi.mock("@/modules/projects/project.service");
vi.mock("@/modules/users/user.service");
vi.mock("@/modules/settings/settings.service");

import { listClientOptions } from "@/modules/clients/client.service";
import { listProjectOptions } from "@/modules/projects/project.service";
import { getSettings } from "@/modules/settings/settings.service";
import { resolveUserNames } from "@/modules/users/user.service";
import {
  changeQuoteStatus,
  createQuote,
  deleteDraftQuote,
  generateQuotePdfDocument,
  getQuote,
  linesAsComputableInput,
  listQuotes,
  updateQuote,
  updateQuoteAttribution,
  updateQuoteDocument,
  updateQuoteTexts,
} from "@/modules/quotes/quote.service";
import { buildPreventiviTools } from "./agent.tools.preventivi";
import type { AgentToolDef } from "./agent.toolkit";

/**
 * Il gruppo preventivi è TypeScript puro: questi test lo esercitano senza
 * nessun LLM e coi service mockati. Le regole di dominio (immutabilità degli
 * accettati, transizioni ammesse, audit) hanno i loro test in
 * quote.test.ts — qui si verifica l'adattatore: cosa viene OFFERTO a chi,
 * cosa arriva al service e cosa torna al modello.
 */

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
/** Member col default del modulo quotes: "read" (vedi access-control/defaults). */
const lettore: AuthUser = { id: "m1", role: Role.member, isActive: true };
const senzaAccesso: AuthUser = { ...lettore, moduleAccess: { quotes: "none" } };

function toolByName(tools: AgentToolDef[], name: string): AgentToolDef {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`tool ${name} non trovato`);
  return t;
}

/** Tool del gruppo per un attore che li ha tutti. */
function tools(actor: AuthUser = owner): AgentToolDef[] {
  return buildPreventiviTools(actor, true);
}

const RIGHE = [
  {
    id: "l1",
    position: 0,
    title: "Design",
    description: "Wireframe e mockup",
    quantity: 2,
    unitPrice: 300,
    taxRate: 22,
    discountAmount: 0,
    lineTotal: 600,
  },
  {
    id: "l2",
    position: 1,
    title: "Sviluppo",
    description: null,
    quantity: 1,
    unitPrice: 500,
    taxRate: 22,
    discountAmount: 0,
    lineTotal: 500,
  },
];

const PREVENTIVO = {
  id: "q1",
  number: "PRE-2026-0007",
  title: "Restyling sito",
  clientId: "c1",
  projectId: null,
  templateId: "legacy-pdflib",
  issuedByUserId: "emittente-storico",
  createdById: "autore-storico",
  issuerTaxRegime: "ordinario",
  status: "sent",
  issueDate: new Date("2026-09-01T00:00:00Z"),
  validUntil: new Date("2026-10-01T00:00:00Z"),
  acceptedAt: null,
  rejectedAt: null,
  currency: "EUR",
  subtotalAmount: 1100,
  discountAmount: 100,
  taxRate: 22,
  taxAmount: 220,
  totalAmount: 1220,
  // notes è un campo rich-text collaborativo: al modello devono arrivare le
  // parole, non i tag.
  notes: "<p>Consegna <strong>entro</strong> ottobre</p>",
  terms: null,
  createdAt: new Date("2026-08-20T09:00:00Z"),
  updatedAt: new Date("2026-08-21T09:00:00Z"),
  lines: RIGHE,
  pdfs: [
    { id: "pdf2", version: 2, fileName: "PRE-2026-0007.pdf", fileSize: 2048, createdAt: new Date("2026-09-02T10:00:00Z") },
    { id: "pdf1", version: 1, fileName: "PRE-2026-0007.pdf", fileSize: 2000, createdAt: new Date("2026-09-01T10:00:00Z") },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listClientOptions).mockResolvedValue([{ id: "c1", name: "ACME Srl" }]);
  vi.mocked(listProjectOptions).mockResolvedValue([]);
  vi.mocked(resolveUserNames).mockResolvedValue(
    new Map([
      ["emittente-storico", "Mario Rossi"],
      ["autore-storico", "Anna Verdi"],
    ]),
  );
  vi.mocked(getSettings).mockResolvedValue({ quoteDefaultTaxRate: 22 } as never);
});

describe("buildPreventiviTools — cosa viene offerto", () => {
  it("senza accesso in lettura al modulo quotes il gruppo è vuoto", () => {
    expect(buildPreventiviTools(senzaAccesso, true)).toEqual([]);
  });

  it.each([
    {
      caso: "sola lettura sul modulo, gate di scrittura aperto",
      actor: lettore,
      canWrite: true,
      attesi: ["lista_preventivi", "leggi_preventivo"],
    },
    {
      caso: "manage sul modulo ma gate di scrittura chiuso",
      actor: owner,
      canWrite: false,
      // L'owner vede anche le fatture: per lui c'è il confronto incrociato.
      attesi: ["lista_preventivi", "leggi_preventivo", "preventivi_senza_fattura"],
    },
  ])("$caso: restano solo le letture", ({ actor, canWrite, attesi }) => {
    expect(buildPreventiviTools(actor, canWrite).map((t) => t.name)).toEqual(attesi);
  });

  it("con manage e gate aperto offre tutto il gruppo, nelle classi di rischio attese", () => {
    // Mappa scritta a mano: la classe decide cosa arriva senza il gate di
    // scrittura, quindi non si deriva dal codice sotto test.
    expect(Object.fromEntries(tools().map((t) => [t.name, t.kind]))).toEqual({
      lista_preventivi: "read",
      leggi_preventivo: "read",
      preventivi_senza_fattura: "read",
      crea_preventivo: "write",
      aggiorna_preventivo: "write",
      compila_preventivo: "write",
      cambia_stato_preventivo: "write",
      cambia_attribuzione_preventivo: "write",
      genera_pdf_preventivo: "write",
      elimina_preventivo: "write",
    });
  });
});

describe("lista_preventivi", () => {
  it("passa i filtri al service e decora le righe col nome del cliente", async () => {
    vi.mocked(listQuotes).mockResolvedValue({
      items: [
        {
          id: "q1",
          number: "PRE-2026-0007",
          clientId: "c1",
          title: "Restyling sito",
          totalAmount: 1220,
          validUntil: new Date("2026-10-01T00:00:00Z"),
          status: "sent",
          currency: "EUR",
        },
      ],
      total: 9,
      page: 1,
      pageSize: 5,
    } as never);

    const out = (await toolByName(tools(), "lista_preventivi").execute({
      clientId: "c1",
      status: "sent",
      limit: 5,
    })) as { totale: number; preventivi: Record<string, unknown>[] };

    expect(listQuotes).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ clientId: "c1", status: "sent", pageSize: 5 }),
    );
    expect(out.totale).toBe(9);
    expect(out.preventivi[0]).toEqual({
      id: "q1",
      numero: "PRE-2026-0007",
      titolo: "Restyling sito",
      cliente: "ACME Srl",
      stato: "sent",
      totale: 1220,
      valuta: "EUR",
      validoFino: "2026-10-01",
    });
  });
});

describe("leggi_preventivo", () => {
  beforeEach(() => {
    vi.mocked(getQuote).mockResolvedValue(PREVENTIVO as never);
  });

  it("proietta testata, righe e totali già calcolati, senza il record intero", async () => {
    const out = (await toolByName(tools(), "leggi_preventivo").execute({ id: "q1" })) as Record<
      string,
      unknown
    >;

    expect(getQuote).toHaveBeenCalledWith(owner, "q1");
    expect(out).toMatchObject({
      numero: "PRE-2026-0007",
      titolo: "Restyling sito",
      cliente: "ACME Srl",
      stato: "sent",
      emesso: "2026-09-01",
      validoFino: "2026-10-01",
      // HTML degradato a parole.
      note: "Consegna entro ottobre",
    });
    expect(out.righe).toEqual([
      {
        id: "l1",
        titolo: "Design",
        descrizione: "Wireframe e mockup",
        quantita: 2,
        prezzoUnitario: 300,
        iva: 22,
        sconto: 0,
        totaleRiga: 600,
      },
      {
        id: "l2",
        titolo: "Sviluppo",
        descrizione: null,
        quantita: 1,
        prezzoUnitario: 500,
        iva: 22,
        sconto: 0,
        totaleRiga: 500,
      },
    ]);
    expect(out.totali).toEqual({
      imponibile: 1100,
      sconto: 100,
      aliquotaIva: 22,
      origineIva: "impostazioni",
      iva: 220,
      totale: 1220,
      valuta: "EUR",
    });
    // Del PDF solo gli estremi dell'ultima versione: nessun file, nessun byte.
    expect(out.pdf).toEqual({ versione: 2, file: "PRE-2026-0007.pdf" });
    for (const grezzo of ["pdfs", "issuedByUserId", "createdAt", "updatedAt"]) {
      expect(out, grezzo).not.toHaveProperty(grezzo);
    }
  });

  it("porta emittente e creatore con id e nome", async () => {
    const out = (await toolByName(tools(), "leggi_preventivo").execute({ id: "q1" })) as Record<
      string,
      unknown
    >;

    expect(out.emittente).toEqual({ id: "emittente-storico", nome: "Mario Rossi" });
    expect(out.creatore).toEqual({ id: "autore-storico", nome: "Anna Verdi" });
  });

  it.each([
    ["regime forfettario dell'emittente", { issuerTaxRegime: "forfettario", taxRate: 0 }, "regime_emittente"],
    ["uguale al default delle impostazioni", { taxRate: 22 }, "impostazioni"],
    ["scelta per questo preventivo", { taxRate: 10 }, "esplicita"],
  ])("origineIva: %s", async (_caso, over, attesa) => {
    vi.mocked(getQuote).mockResolvedValue({ ...PREVENTIVO, ...over } as never);

    const out = (await toolByName(tools(), "leggi_preventivo").execute({ id: "q1" })) as {
      totali: { origineIva: string };
    };

    expect(out.totali.origineIva).toBe(attesa);
  });

  it.each([
    ["legacy", PREVENTIVO, { note: true, termini: false }],
    [
      "editor",
      { ...PREVENTIVO, templateId: "qursor-standard-v1", sectionsConfig: [], clauses: [], timelineItems: [] },
      { note: false, termini: false },
    ],
  ])("noteETerminiNelDocumento: %s", async (_caso, preventivo, attesa) => {
    vi.mocked(getQuote).mockResolvedValue(preventivo as never);

    const out = (await toolByName(tools(), "leggi_preventivo").execute({ id: "q1" })) as Record<
      string,
      unknown
    >;

    expect(out.noteETerminiNelDocumento).toEqual(attesa);
  });
});

describe("crea_preventivo", () => {
  const CREATO = {
    id: "q9",
    number: "PRE-2026-0009",
    title: "Nuovo lavoro",
    status: "draft",
    totalAmount: 1220,
    currency: "EUR",
    validUntil: new Date("2026-10-01T00:00:00Z"),
  };

  it("emittente = utente corrente (mai chiesto al modello) e riporta il numero riservato", async () => {
    vi.mocked(createQuote).mockResolvedValue(CREATO as never);

    const out = (await toolByName(tools(), "crea_preventivo").execute({
      clientId: "c1",
      title: "Nuovo lavoro",
      lines: [{ title: "Voce", quantity: 2, unitPrice: 500 }],
    })) as { creato: { numero: string; stato: string } };

    expect(createQuote).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ clientId: "c1", issuedByUserId: owner.id }),
    );
    expect(out.creato).toMatchObject({ numero: "PRE-2026-0009", stato: "draft" });
  });

  it("emittente e creatore nominati dal modello passano al service al posto dell'utente corrente", async () => {
    vi.mocked(createQuote).mockResolvedValue(CREATO as never);

    await toolByName(tools(), "crea_preventivo").execute({
      clientId: "c1",
      issuedByUserId: "u-mario",
      createdById: "u-anna",
      lines: [{ title: "Voce", quantity: 1, unitPrice: 100 }],
    });

    expect(createQuote).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ issuedByUserId: "u-mario", createdById: "u-anna" }),
    );
  });

  it("\"me\" per emittente e creatore diventa l'id dell'utente corrente", async () => {
    vi.mocked(createQuote).mockResolvedValue(CREATO as never);

    await toolByName(tools(), "crea_preventivo").execute({
      clientId: "c1",
      issuedByUserId: "me",
      createdById: "me",
      lines: [{ title: "Voce", quantity: 1, unitPrice: 100 }],
    });

    expect(createQuote).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ issuedByUserId: owner.id, createdById: owner.id }),
    );
  });

  it.each([
    { caso: "quantità zero", riga: { quantity: 0, unitPrice: 100 } },
    { caso: "quantità negativa", riga: { quantity: -1, unitPrice: 100 } },
    { caso: "prezzo unitario negativo", riga: { quantity: 1, unitPrice: -50 } },
  ])("una riga con $caso non arriva nemmeno al service", async ({ riga }) => {
    const out = (await toolByName(tools(), "crea_preventivo").execute({
      clientId: "c1",
      lines: [{ title: "Voce", ...riga }],
    })) as { errore: string };

    expect(out.errore).toContain("VALIDATION_ERROR");
    expect(createQuote).not.toHaveBeenCalled();
  });

  it("una riga a prezzo zero è ammessa (unitPrice >= 0: voce inclusa)", async () => {
    vi.mocked(createQuote).mockResolvedValue(CREATO as never);

    await toolByName(tools(), "crea_preventivo").execute({
      clientId: "c1",
      lines: [{ title: "Voce inclusa", quantity: 1, unitPrice: 0 }],
    });

    expect(createQuote).toHaveBeenCalled();
  });
});

describe("cambia_attribuzione_preventivo", () => {
  it("passa al service solo i campi nominati e riporta emittente, creatore e totale", async () => {
    vi.mocked(updateQuoteAttribution).mockResolvedValue({
      ...PREVENTIVO,
      issuedByUserId: "u-mario",
      createdById: "u-anna",
    } as never);

    const out = (await toolByName(tools(), "cambia_attribuzione_preventivo").execute({
      id: "q1",
      issuedByUserId: "u-mario",
    })) as { aggiornato: Record<string, unknown> };

    expect(updateQuoteAttribution).toHaveBeenCalledWith(owner, "q1", {
      issuedByUserId: "u-mario",
    });
    expect(out.aggiornato).toMatchObject({ emittente: "u-mario", creatore: "u-anna", totale: 1220 });
  });

  it("\"me\" diventa l'id dell'utente corrente", async () => {
    vi.mocked(updateQuoteAttribution).mockResolvedValue(PREVENTIVO as never);

    await toolByName(tools(), "cambia_attribuzione_preventivo").execute({
      id: "q1",
      issuedByUserId: "me",
      createdById: "me",
    });

    expect(updateQuoteAttribution).toHaveBeenCalledWith(owner, "q1", {
      issuedByUserId: owner.id,
      createdById: owner.id,
    });
  });
});

describe("aggiorna_preventivo", () => {
  it("ricompone dal preventivo attuale i campi non passati, senza riassegnare l'emittente", async () => {
    vi.mocked(getQuote).mockResolvedValue(PREVENTIVO as never);
    vi.mocked(updateQuote).mockResolvedValue({
      ...PREVENTIVO,
      title: "Restyling sito v2",
    } as never);

    await toolByName(tools(), "aggiorna_preventivo").execute({
      id: "q1",
      title: "Restyling sito v2",
    });

    expect(updateQuote).toHaveBeenCalledWith(
      owner,
      "q1",
      expect.objectContaining({
        title: "Restyling sito v2",
        clientId: "c1",
        // Omessi, tornerebbero al default dello schema (0 / IVA da impostazioni).
        discountAmount: 100,
        taxRate: 22,
        // updateQuote sostituisce le righe in blocco: senza `lines` in input
        // vanno rimandate quelle attuali, o si perderebbero.
        lines: [
          { title: "Design", description: "Wireframe e mockup", quantity: 2, unitPrice: 300, taxRate: 22, discountAmount: 0 },
          { title: "Sviluppo", description: undefined, quantity: 1, unitPrice: 500, taxRate: 22, discountAmount: 0 },
        ],
      }),
    );
    const payload = vi.mocked(updateQuote).mock.calls[0][2] as Record<string, unknown>;
    expect(payload).not.toHaveProperty("issuedByUserId");
  });
});

describe("compila_preventivo", () => {
  /** Lo stesso preventivo, ma nato nell'editor del documento. */
  const DOCUMENTO = {
    ...PREVENTIVO,
    templateId: "qursor-standard-v1",
    sectionsConfig: [{ key: "garanzia", enabled: false, position: 0 }],
    clauses: [
      {
        id: "k1",
        position: 0,
        title: "Pagamenti",
        bodyHtml: "<p>30 giorni</p>",
        sourceTemplateId: null,
      },
    ],
  };

  const compila = (input: Record<string, unknown>) =>
    toolByName(tools(), "compila_preventivo").execute({ id: "q1", ...input });

  /** Secondo argomento passato al service del documento. */
  const payload = () =>
    vi.mocked(updateQuoteDocument).mock.calls[0][2] as Record<string, unknown>;

  beforeEach(async () => {
    // Il mapping delle righe salvate è del service: qui si usa quello vero.
    const reale = await vi.importActual<typeof import("@/modules/quotes/quote.service")>(
      "@/modules/quotes/quote.service",
    );
    vi.mocked(linesAsComputableInput).mockImplementation(reale.linesAsComputableInput);
    vi.mocked(getQuote).mockResolvedValue(DOCUMENTO as never);
    vi.mocked(updateQuoteDocument).mockResolvedValue(DOCUMENTO as never);
  });

  it.each([
    [
      "ritocca per id solo i campi passati",
      { phases: [{ id: "l1", amount: 800 }] },
      [
        { id: "l1", title: "Design", quantity: 1, unitPrice: 800 },
        { id: "l2", title: "Sviluppo", quantity: 1, unitPrice: 500 },
      ],
    ],
    [
      "accoda una fase nuova",
      { phases: [{ title: "Test", amount: 300 }] },
      [{ id: "l1" }, { id: "l2" }, { title: "Test", quantity: 1, unitPrice: 300 }],
    ],
    ["elimina solo quella indicata", { removePhaseIds: ["l1"] }, [{ id: "l2" }]],
  ])("fasi: %s", async (_caso, input, attese) => {
    await compila(input);

    expect(payload()).toMatchObject({ expectedUpdatedAt: DOCUMENTO.updatedAt.toISOString() });
    expect(payload().lines).toEqual(attese.map((a) => expect.objectContaining(a)));
  });

  it("il markdown del modello arriva al documento come lista vera", async () => {
    await compila({ phases: [{ id: "l2", description: "- analisi\n- sviluppo" }] });

    const [, sviluppo] = payload().lines as Record<string, unknown>[];
    expect(sviluppo.descriptionHtml).toMatch(/<ul>[\s\S]*<li>[\s\S]*analisi[\s\S]*<\/ul>/);
  });

  it("sezioni: si uniscono per chiave, un titolo senza chiave ne crea una personalizzata", async () => {
    await compila({
      sections: [
        { key: "garanzia", content: "12 mesi" },
        { title: "Tecnologie", content: "Next.js" },
      ],
    });

    expect(payload().sectionsConfig).toEqual([
      { key: "garanzia", enabled: true, position: 0, contentHtml: "<p>12 mesi</p>" },
      {
        key: expect.stringMatching(/^custom-/),
        title: "Tecnologie",
        enabled: true,
        position: 1,
        contentHtml: "<p>Next.js</p>",
      },
    ]);
  });

  it("testata: cliente, progetto, date, IVA e sconto passano al documento con lo stesso token di concorrenza", async () => {
    await compila({
      clientId: "c2",
      projectId: "p1",
      issueDate: "2026-11-01",
      validUntil: "2026-11-30",
      taxRate: 10,
      discountAmount: 50,
    });

    expect(payload()).toEqual({
      expectedUpdatedAt: DOCUMENTO.updatedAt.toISOString(),
      clientId: "c2",
      projectId: "p1",
      issueDate: "2026-11-01",
      validUntil: "2026-11-30",
      taxRate: 10,
      discountAmount: 50,
    });
    // La scrittura deliberata dell'agente lascia traccia in audit.
    expect(vi.mocked(updateQuoteDocument).mock.calls[0][3]).toEqual({ audit: true });
    expect(updateQuoteTexts).not.toHaveBeenCalled();
  });

  it("note e termini vanno al service dei testi (\"\" svuota) e, da soli, non riscrivono il documento", async () => {
    vi.mocked(updateQuoteTexts).mockResolvedValue(DOCUMENTO as never);

    await compila({ notes: "", terms: "Pagamento 30 giorni" });

    expect(updateQuoteTexts).toHaveBeenCalledWith(owner, "q1", {
      notes: "",
      terms: "<p>Pagamento 30 giorni</p>",
    });
    expect(updateQuoteDocument).not.toHaveBeenCalled();
  });

  it("note e titolo insieme: prima il documento, poi i testi", async () => {
    vi.mocked(updateQuoteTexts).mockResolvedValue(DOCUMENTO as never);

    await compila({ title: "Nuovo", notes: "Ciao" });

    expect(updateQuoteDocument).toHaveBeenCalledTimes(1);
    expect(vi.mocked(updateQuoteDocument).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(updateQuoteTexts).mock.invocationCallOrder[0],
    );
    expect(payload()).not.toHaveProperty("notes");
  });

  it.each([
    ["accesa da sola quando riceve un testo", { title: "Nuova", content: "Testo" }, true],
    ["resta spenta senza testo", { title: "Nuova" }, false],
    ["enabled esplicito vince sul testo", { title: "Nuova", content: "Testo", enabled: false }, false],
  ])("sezione personalizzata nuova: %s", async (_caso, sezione, attesa) => {
    await compila({ sections: [sezione] });

    const [, nuova] = payload().sectionsConfig as { enabled: boolean }[];
    expect(nuova.enabled).toBe(attesa);
  });

  it("l'esito riporta chiave e stato di ogni sezione, così una spenta si nota", async () => {
    vi.mocked(updateQuoteDocument).mockResolvedValue({
      ...DOCUMENTO,
      sectionsConfig: [{ key: "garanzia", enabled: true, position: 0 }],
    } as never);

    const out = (await compila({ sections: [{ key: "garanzia", content: "12 mesi" }] })) as {
      compilato: { sezioni: unknown[] };
    };

    expect(out.compilato.sezioni).toEqual([
      { chiave: "garanzia", titolo: expect.any(String), attiva: true },
    ]);
  });

  it("una sezione personalizzata spenta riceve un testo in una chiamata successiva: si accende", async () => {
    const spenta = { key: "custom-abc", title: "Architettura", enabled: false, position: 1 };
    vi.mocked(getQuote).mockResolvedValue({
      ...DOCUMENTO,
      sectionsConfig: [...DOCUMENTO.sectionsConfig, spenta],
    } as never);

    await compila({ sections: [{ key: "custom-abc", content: "Next.js" }] });

    expect(payload().sectionsConfig).toEqual([
      DOCUMENTO.sectionsConfig[0],
      { ...spenta, enabled: true, contentHtml: "<p>Next.js</p>" },
    ]);
  });

  it.each([
    ["preventivo legacy", { ...PREVENTIVO }, { title: "Nuovo" }],
    ["fase inesistente", DOCUMENTO, { phases: [{ id: "inventata", title: "X" }] }],
    ["clausola nuova senza testo", DOCUMENTO, { clauses: [{ title: "Recesso" }] }],
  ])("%s: errore leggibile, nessuna scrittura", async (_caso, preventivo, input) => {
    vi.mocked(getQuote).mockResolvedValue(preventivo as never);

    const out = (await compila(input)) as { errore?: string };

    expect(out.errore).toMatch(/^VALIDATION_ERROR/);
    expect(updateQuoteDocument).not.toHaveBeenCalled();
  });
});

describe("cambia_stato_preventivo", () => {
  it("passa lo stato al flusso dedicato del service (audit e timeline stanno lì)", async () => {
    vi.mocked(changeQuoteStatus).mockResolvedValue({
      id: "q1",
      number: "PRE-2026-0007",
      status: "accepted",
    } as never);

    const out = (await toolByName(tools(), "cambia_stato_preventivo").execute({
      id: "q1",
      status: "accepted",
    })) as { aggiornato: { stato: string } };

    expect(changeQuoteStatus).toHaveBeenCalledWith(owner, "q1", { status: "accepted" });
    expect(out.aggiornato.stato).toBe("accepted");
  });
});

describe("genera_pdf_preventivo", () => {
  it("restituisce i soli metadati del file: niente byte del PDF nel contesto", async () => {
    vi.mocked(getQuote).mockResolvedValue(PREVENTIVO as never);
    vi.mocked(generateQuotePdfDocument).mockResolvedValue({
      id: "pdf3",
      version: 3,
      fileName: "PRE-2026-0007.pdf",
      fileSize: 4096,
      createdAt: new Date("2026-09-03T10:00:00Z"),
    });

    const out = await toolByName(tools(), "genera_pdf_preventivo").execute({ id: "q1" });

    expect(generateQuotePdfDocument).toHaveBeenCalledWith(owner, "q1");
    // toEqual esatto: la proiezione è il contratto, nessun campo in più.
    expect(out).toEqual({
      pdf: { preventivo: "PRE-2026-0007", versione: 3, file: "PRE-2026-0007.pdf" },
    });
  });
});

describe("elimina_preventivo", () => {
  it("passa dal service delle bozze e dichiara numero e titolo di quella eliminata", async () => {
    vi.mocked(deleteDraftQuote).mockResolvedValue({ ...PREVENTIVO, status: "draft" } as never);

    const out = (await toolByName(tools(), "elimina_preventivo").execute({ id: "q1" })) as {
      eliminato: Record<string, unknown>;
    };

    expect(deleteDraftQuote).toHaveBeenCalledWith(owner, "q1");
    expect(out.eliminato).toEqual({
      id: "q1",
      numero: "PRE-2026-0007",
      titolo: "Restyling sito",
      stato: "draft",
    });
  });

  it("il rifiuto del service (non bozza, PDF, già inviata) torna al modello come errore leggibile", async () => {
    const { ConflictError } = await import("@/lib/errors");
    vi.mocked(deleteDraftQuote).mockRejectedValue(new ConflictError("già inviato"));

    const out = (await toolByName(tools(), "elimina_preventivo").execute({ id: "q1" })) as {
      errore: string;
    };

    expect(out.errore).toContain("CONFLICT");
  });
});
