import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";

vi.mock("@/modules/clients/client.service");
vi.mock("@/modules/invoices/invoice.service");
vi.mock("@/modules/projects/project.service");
vi.mock("@/modules/quotes/quote.service");

import { listClientOptions } from "@/modules/clients/client.service";
import {
  createInvoice,
  createInvoiceFromQuote,
  getInvoice,
  listInvoices,
  updateInvoice,
} from "@/modules/invoices/invoice.service";
import { listProjectOptions } from "@/modules/projects/project.service";
import { getQuote } from "@/modules/quotes/quote.service";
import type { AgentToolDef } from "./agent.toolkit";
import { buildFattureTools } from "./agent.tools.fatture";

/**
 * Il gruppo è TypeScript puro: questi test lo esercitano senza nessun LLM.
 * I service sono mockati — la loro logica (permessi, transizioni, audit,
 * ripristino del preventivo) ha già i suoi test in invoice.test.ts; qui si
 * verifica l'adattatore: cosa viene OFFERTO a chi, le proiezioni e il payload
 * che arriva al service.
 */

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
/** Member con la sola lettura sul modulo invoices (default member: "none"). */
const lettore: AuthUser = {
  id: "m1",
  role: Role.member,
  isActive: true,
  moduleAccess: { invoices: "read" },
};
const senzaFatture: AuthUser = { id: "m2", role: Role.member, isActive: true };

function toolByName(tools: AgentToolDef[], name: string): AgentToolDef {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`tool ${name} non trovato`);
  return t;
}

const strumento = (name: string, actor: AuthUser = owner, canWrite = true) =>
  toolByName(buildFattureTools(actor, canWrite), name);

const FATTURA = {
  id: "f1",
  number: "FT-2026-003",
  status: "issued",
  clientId: "c1",
  projectId: null,
  quoteId: "q1",
  issuedByUserId: "o1",
  issueDate: new Date("2026-09-01T00:00:00Z"),
  dueDate: new Date("2026-10-01T00:00:00Z"),
  currency: "EUR",
  subtotalAmount: 1000,
  discountAmount: 0,
  issuerTaxRegime: "ordinario",
  contributoPrevidenzialeRate: 0,
  contributoPrevidenzialeAmount: 0,
  taxRate: 22,
  taxAmount: 220,
  marcaDaBolloApplied: false,
  marcaDaBolloAmount: 0,
  totalAmount: 1220,
  paidAmount: 0,
  notes: null,
  lines: [
    {
      id: "l1",
      position: 0,
      title: "Sviluppo",
      description: null,
      quantity: 10,
      unitPrice: 100,
      taxRate: 22,
      discountAmount: 0,
      lineTotal: 1000,
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listClientOptions).mockResolvedValue([]);
  vi.mocked(listProjectOptions).mockResolvedValue([]);
});

describe("buildFattureTools — cancello dell'offerta", () => {
  it("chi non legge le fatture non riceve il gruppo", () => {
    expect(buildFattureTools(senzaFatture, true)).toEqual([]);
  });

  it.each([
    ["con la sola lettura sul modulo invoices", lettore, true],
    ["con manage sulle fatture ma senza scrittura dell'agente", owner, false],
  ])("%s vengono offerte solo le letture", (_caso, actor, canWrite) => {
    expect(buildFattureTools(actor, canWrite).map((t) => t.name)).toEqual([
      "lista_fatture",
      "leggi_fattura",
    ]);
  });

  it("con manage e scrittura abilitata il gruppo è completo, coi rischi dichiarati", () => {
    // Snapshot scritto a mano (non derivato dai tool): la classe di rischio
    // decide cosa arriva senza il gate di scrittura.
    expect(buildFattureTools(owner, true).map((t) => [t.name, t.kind])).toEqual([
      ["lista_fatture", "read"],
      ["leggi_fattura", "read"],
      ["crea_fattura", "write"],
      ["crea_fattura_da_preventivo", "write"],
      ["aggiorna_fattura", "write"],
      ["cambia_stato_fattura", "write"],
    ]);
  });
});

describe("lista_fatture", () => {
  it("passa i filtri al service e decora le righe col nome del cliente", async () => {
    vi.mocked(listInvoices).mockResolvedValue({
      items: [
        {
          id: "f1",
          number: "FT-2026-003",
          clientId: "c1",
          totalAmount: 1220,
          paidAmount: 220,
          dueDate: new Date("2026-10-31T10:00:00Z"),
          status: "issued",
          currency: "EUR",
        },
      ],
      total: 7,
      page: 1,
      pageSize: 5,
    } as never);
    vi.mocked(listClientOptions).mockResolvedValue([{ id: "c1", name: "ACME Srl" }]);

    const out = (await strumento("lista_fatture").execute({
      status: "issued",
      limit: 5,
    })) as { totale: number; fatture: Record<string, unknown>[] };

    expect(listInvoices).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ status: "issued", pageSize: 5 }),
    );
    expect(out.totale).toBe(7);
    expect(out.fatture[0]).toEqual({
      id: "f1",
      numero: "FT-2026-003",
      cliente: "ACME Srl",
      stato: "issued",
      totale: 1220,
      pagato: 220,
      valuta: "EUR",
      scadenza: "2026-10-31",
    });
  });
});

describe("leggi_fattura", () => {
  it("proietta testata, righe e il numero del preventivo collegato", async () => {
    vi.mocked(getInvoice).mockResolvedValue(FATTURA as never);
    vi.mocked(getQuote).mockResolvedValue({ number: "PRV-2026-001" } as never);

    const out = (await strumento("leggi_fattura").execute({ invoiceId: "f1" })) as {
      emissione: string;
      righe: Record<string, unknown>[];
      totali: Record<string, unknown>;
      preventivo: unknown;
    };

    expect(out.emissione).toBe("2026-09-01");
    expect(out.righe[0]).toEqual({
      titolo: "Sviluppo",
      descrizione: null,
      quantita: 10,
      prezzoUnitario: 100,
      iva: 22,
      sconto: 0,
      totaleRiga: 1000,
    });
    expect(out.totali).toEqual({
      imponibile: 1000,
      iva: { aliquota: 22, importo: 220 },
      totale: 1220,
      pagato: 0,
      valuta: "EUR",
    });
    expect(out.preventivo).toEqual({ id: "q1", numero: "PRV-2026-001" });
  });

  it("sconto, contributo previdenziale e marca da bollo compaiono solo quando ci sono", async () => {
    vi.mocked(getInvoice).mockResolvedValue({
      ...FATTURA,
      quoteId: null,
      discountAmount: 100,
      contributoPrevidenzialeRate: 4,
      contributoPrevidenzialeAmount: 36,
      marcaDaBolloApplied: true,
      marcaDaBolloAmount: 2,
    } as never);

    const out = (await strumento("leggi_fattura").execute({ invoiceId: "f1" })) as {
      totali: Record<string, unknown>;
      preventivo: unknown;
    };

    expect(out.totali).toMatchObject({
      sconto: 100,
      contributoPrevidenziale: { aliquota: 4, importo: 36 },
      marcaDaBollo: 2,
    });
    expect(out.preventivo).toBeNull();
    expect(getQuote).not.toHaveBeenCalled();
  });
});

describe("crea_fattura e crea_fattura_da_preventivo", () => {
  it("la descrizione di crea_fattura dice che la numerazione dipende dalla modalità", () => {
    const tool = strumento("crea_fattura");
    expect(tool.description).toMatch(/numerazione dell'azienda/);
    expect(tool.description).toMatch(/numerazione di chi emette/);
  });

  it("crea_fattura passa dall'actor e riporta il numero assegnato dalla numerazione", async () => {
    vi.mocked(createInvoice).mockResolvedValue({
      id: "f1",
      number: "FT-2026-003",
      status: "draft",
      totalAmount: 1220,
      currency: "EUR",
      issueDate: new Date("2026-09-12T00:00:00Z"),
      dueDate: null,
    } as never);

    const out = (await strumento("crea_fattura").execute({
      clientId: "c1",
      lines: [{ title: "Sviluppo", quantity: 10, unitPrice: 100 }],
    })) as { creata: Record<string, unknown> };

    expect(createInvoice).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ clientId: "c1" }),
    );
    expect(out.creata).toMatchObject({ numero: "FT-2026-003", stato: "draft" });
  });

  it("crea_fattura_da_preventivo delega tutto a createInvoiceFromQuote col solo quoteId", async () => {
    vi.mocked(createInvoiceFromQuote).mockResolvedValue({
      id: "f9",
      number: "FT-2026-004",
      status: "draft",
      totalAmount: 500,
      currency: "EUR",
      issueDate: null,
      dueDate: null,
    } as never);

    const out = (await strumento("crea_fattura_da_preventivo").execute({
      quoteId: "q1",
    })) as { creata: Record<string, unknown> };

    expect(createInvoiceFromQuote).toHaveBeenCalledWith(owner, "q1");
    expect(createInvoice).not.toHaveBeenCalled();
    expect(out.creata).toMatchObject({ numero: "FT-2026-004", daPreventivo: "q1" });
  });
});

describe("aggiorna_fattura", () => {
  it("rimanda i campi fiscali e le righe esistenti: cambiare le note non azzera i totali", async () => {
    // updateInvoice riscrive il documento e ricalcola i totali da ciò che
    // riceve: senza il merge, uno sconto di testata tornerebbe a 0 e la marca
    // da bollo sparirebbe a ogni modifica di un altro campo.
    vi.mocked(getInvoice).mockResolvedValue({
      ...FATTURA,
      discountAmount: 100,
      contributoPrevidenzialeRate: 4,
      marcaDaBolloApplied: true,
      marcaDaBolloAmount: 2,
    } as never);
    vi.mocked(updateInvoice).mockResolvedValue({
      id: "f1",
      number: "FT-2026-003",
      status: "issued",
      totalAmount: 1220,
      currency: "EUR",
    } as never);

    await strumento("aggiorna_fattura").execute({
      invoiceId: "f1",
      notes: "Pagamento a 30 giorni",
    });

    expect(updateInvoice).toHaveBeenCalledWith(
      owner,
      "f1",
      expect.objectContaining({
        clientId: "c1",
        notes: "Pagamento a 30 giorni",
        discountAmount: 100,
        taxRate: 22,
        contributoPrevidenzialeRate: 4,
        marcaDaBolloApplied: true,
        marcaDaBolloAmount: 2,
        // `description: undefined`, non null: invoiceLineSchema non accetta
        // null e una riga senza descrizione farebbe fallire l'update.
        lines: [
          {
            title: "Sviluppo",
            description: undefined,
            quantity: 10,
            unitPrice: 100,
            taxRate: 22,
            discountAmount: 0,
          },
        ],
      }),
    );
  });
});

describe("regole di dominio dell'input, a livello di schema del tool", () => {
  const rigaValida = { title: "Sviluppo", quantity: 1, unitPrice: 100 };
  const schemaCrea = () => strumento("crea_fattura").inputSchema;

  it("una fattura con almeno una riga valida passa", () => {
    expect(schemaCrea().safeParse({ clientId: "c1", lines: [rigaValida] }).success).toBe(true);
  });

  it.each([
    ["nessuna riga", { clientId: "c1", lines: [] }],
    ["quantità zero", { clientId: "c1", lines: [{ ...rigaValida, quantity: 0 }] }],
    ["prezzo unitario negativo", { clientId: "c1", lines: [{ ...rigaValida, unitPrice: -1 }] }],
    ["data non YYYY-MM-DD", { clientId: "c1", lines: [rigaValida], issueDate: "domani" }],
  ])("%s viene rifiutata", (_caso, input) => {
    expect(schemaCrea().safeParse(input).success).toBe(false);
  });

  it("aggiorna_fattura non accetta un elenco di righe vuoto (sostituirebbe tutto con nulla)", () => {
    const schema = strumento("aggiorna_fattura").inputSchema;

    expect(schema.safeParse({ invoiceId: "f1", lines: [] }).success).toBe(false);
    expect(schema.safeParse({ invoiceId: "f1" }).success).toBe(true);
  });
});
