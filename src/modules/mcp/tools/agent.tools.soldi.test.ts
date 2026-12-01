import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";

vi.mock("@/modules/money/money.service");
vi.mock("@/modules/personal-finance/personal-finance.service");

import {
  getAccountStatement,
  getMovementsTotals,
  listAccounts,
  listMovements,
} from "@/modules/money/money.service";
import { getPersonalFinanceOverview } from "@/modules/personal-finance/personal-finance.service";
import { buildFinanzaPersonaleTools, buildSoldiTools } from "./agent.tools.soldi";
import type { AgentToolDef } from "./agent.toolkit";

/**
 * Il gruppo soldi è un adattatore sottile sopra money.service (mockato qui:
 * la sua logica ha già i suoi test). Si verifica l'adattatore: chi riceve i
 * tool, che restino di sola lettura, e le proiezioni.
 */

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function toolByName(tools: AgentToolDef[], name: string): AgentToolDef {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`tool ${name} non trovato`);
  return t;
}

// Solo conti aziendali: money.service (mockato qui) non restituisce mai un
// conto personale a questi tool (vedi il commento in testa a money.service).
const CONTI = [
  {
    id: "a1",
    name: "Banca",
    type: "bank",
    currency: "EUR",
    initialBalance: 1000,
    isActive: true,
    ownerUserId: null,
    balance: 1500.5,
  },
  {
    id: "a2",
    name: "Cassa",
    type: "cash",
    currency: "EUR",
    initialBalance: 0,
    isActive: true,
    ownerUserId: null,
    balance: 200.25,
  },
];

const MOVIMENTO = {
  id: "mv1",
  fromAccountId: null,
  toAccountId: "a1",
  amount: 500,
  movementDate: new Date("2026-09-01T10:00:00Z"),
  reason: "Saldo fattura 2026-12",
  paymentId: "p1",
  expenseId: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listAccounts).mockResolvedValue(CONTI as never);
});

describe("buildSoldiTools — offerta", () => {
  it("richiede manage sul modulo money: la sola lettura non basta", () => {
    // Ogni funzione di money.service pretende "manage" anche in lettura: a chi
    // ha solo "read" questi tool risponderebbero soltanto FORBIDDEN.
    const soloLettura: AuthUser = { ...member, moduleAccess: { money: "read" } };

    expect(buildSoldiTools(owner).map((t) => t.name)).toEqual([
      "saldo_conti",
      "lista_movimenti",
      "estratto_conto",
    ]);
    expect(buildSoldiTools(member)).toEqual([]);
    expect(buildSoldiTools(soloLettura)).toEqual([]);
  });

  it("è di sola lettura per scelta: nessun tool scrive sui soldi", () => {
    // Il saldo è derivato dai movimenti: una scrittura sbagliata dell'agente
    // non si "corregge", va rettificata a mano con un altro movimento.
    for (const t of buildSoldiTools(owner)) {
      expect(t.kind, t.name).toBe("read");
      expect(t.name, t.name).not.toMatch(/^(crea_|aggiorna_|elimina_)/);
    }
  });
});

describe("saldo_conti", () => {
  it("somma i saldi dei conti", async () => {
    const out = (await toolByName(buildSoldiTools(owner), "saldo_conti").execute(
      {},
    )) as {
      totale: number;
      saldoComplessivo: number;
      conti: { nome: string }[];
    };

    expect(out.totale).toBe(2);
    expect(out.saldoComplessivo).toBe(1700.75);
    expect(out.conti.map((c) => c.nome)).toEqual(["Banca", "Cassa"]);
  });
});

describe("lista_movimenti", () => {
  beforeEach(() => {
    vi.mocked(listMovements).mockResolvedValue({
      items: [MOVIMENTO],
      total: 37,
      page: 1,
      pageSize: 5,
    } as never);
    vi.mocked(getMovementsTotals).mockResolvedValue({ income: 1000, expense: 400 });
  });

  it("chiede elenco e totali con gli stessi filtri, in una chiamata sola", async () => {
    const out = (await toolByName(buildSoldiTools(owner), "lista_movimenti").execute({
      accountId: "a1",
      limit: 5,
    })) as { totale: number; totaliDelFiltro: Record<string, unknown> };

    expect(listMovements).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ accountId: "a1", page: 1, pageSize: 5 }),
    );
    expect(getMovementsTotals).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ accountId: "a1" }),
    );
    expect(out.totale).toBe(37);
    expect(out.totaliDelFiltro).toEqual({
      entrate: 1000,
      uscite: 400,
      saldo: 600,
      valuta: "EUR",
    });
  });

  it("decora i movimenti coi nomi dei conti e con l'origine, non con gli id", async () => {
    const out = (await toolByName(buildSoldiTools(owner), "lista_movimenti").execute(
      {},
    )) as { movimenti: Record<string, unknown>[] };

    expect(out.movimenti[0]).toEqual({
      id: "mv1",
      data: "2026-09-01",
      importo: 500,
      valuta: "EUR",
      da: null,
      a: "Banca",
      causale: "Saldo fattura 2026-12",
      origine: "incasso",
    });
  });
});

describe("estratto_conto", () => {
  it("compatta l'andamento al mese e taglia i movimenti al limite", async () => {
    vi.mocked(getAccountStatement).mockResolvedValue({
      account: CONTI[0],
      totals: { income: 1000, expense: 400 },
      monthly: [
        {
          month: "2026-08-01T00:00:00.000Z",
          income: 100,
          expense: 50,
          balance: 1450.5,
        },
        {
          month: "2026-09-01T00:00:00.000Z",
          income: 500,
          expense: 0,
          balance: 1500.5,
        },
      ],
      movements: {
        items: [MOVIMENTO, { ...MOVIMENTO, id: "mv2" }],
        total: 37,
        page: 1,
        pageSize: 1,
      },
    } as never);

    const out = (await toolByName(buildSoldiTools(owner), "estratto_conto").execute({
      accountId: "a1",
      limit: 1,
    })) as {
      totali: { saldo: number };
      andamentoMensile: { mese: string; saldoFineMese: number }[];
      movimenti: { totale: number; ultimi: { id: string }[] };
    };

    expect(getAccountStatement).toHaveBeenCalledWith(
      owner,
      "a1",
      expect.objectContaining({ page: 1, pageSize: 1 }),
    );
    expect(out.totali.saldo).toBe(600);
    expect(out.andamentoMensile).toEqual([
      { mese: "2026-08", entrate: 100, uscite: 50, saldoFineMese: 1450.5 },
      { mese: "2026-09", entrate: 500, uscite: 0, saldoFineMese: 1500.5 },
    ]);
    expect(out.movimenti.totale).toBe(37);
    expect(out.movimenti.ultimi.map((m) => m.id)).toEqual(["mv1"]);
  });
});

describe("finanza_personale", () => {
  it("non è offerto a chi ha la finanza personale disattivata", () => {
    const spento: AuthUser = { ...member, moduleAccess: { personal_finance: "none" } };
    expect(buildFinanzaPersonaleTools(spento)).toEqual([]);
  });

  it("proietta totali e conti, e mette prima le fatture da incassare senza le annullate", async () => {
    const fattura = (number: string, status: string) => ({
      number,
      status,
      clientName: "Mario",
      issueDate: new Date("2026-03-01T10:00:00Z"),
      paidAt: null,
      amount: 100,
      currency: "EUR",
    });
    vi.mocked(getPersonalFinanceOverview).mockResolvedValue({
      year: 2026,
      rates: { personalTaxRate: 25, companyTaxRate: null },
      stats: {
        invoiced: 300, collected: 100, collectedPersonal: 100, collectedCompany: 0,
        taxAccrued: 25, taxPaid: 0, taxDue: 25, net: 75,
      },
      invoices: [fattura("1", "paid"), fattura("2", "cancelled"), fattura("3", "issued")],
      accounts: {
        pickable: [],
        personalMain: { id: "p1", name: "Mio conto", ownerUserId: "m1", balance: 900 },
        personalTax: null,
        companyMain: null,
        companyTax: null,
      },
    } as never);

    const [t] = buildFinanzaPersonaleTools(member);
    const out = (await t.execute({ anno: 2026 })) as {
      totali: { tasseDaVersare: number };
      conti: { personale: unknown; tasse: unknown };
      fatture: { totale: number; elenco: { numero: string }[] };
    };

    expect(getPersonalFinanceOverview).toHaveBeenCalledWith(member, { year: 2026 });
    expect(out.totali.tasseDaVersare).toBe(25);
    expect(out.conti).toEqual({ personale: { nome: "Mio conto", saldo: 900 }, tasse: null });
    expect(out.fatture.totale).toBe(2);
    expect(out.fatture.elenco.map((f) => f.numero)).toEqual(["3", "1"]);
  });
});
