import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";

vi.mock("@/modules/leads/lead.service");
vi.mock("@/modules/clients/client.service");

import {
  changeLeadStatus,
  convertLead,
  createLead,
  getLead,
  listLeadContacts,
  listLeads,
  updateLead,
} from "@/modules/leads/lead.service";
import { getClient } from "@/modules/clients/client.service";
import type { AgentToolDef } from "./agent.toolkit";
import { buildLeadTools } from "./agent.tools.lead";

/**
 * Il gruppo lead del registro è TypeScript puro: qui si esercita senza LLM e
 * coi service mockati — la loro logica (permessi, audit, transazioni) ha già i
 * suoi test in src/modules/leads. Quello che si verifica è l'adattatore: cosa
 * viene OFFERTO a chi, le proiezioni compatte e i due giri non ovvi
 * (expectedUpdatedAt in aggiornamento, conversione in cliente).
 */

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
/** Default member: `leads: read` — legge la pipeline, non la gestisce. */
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };
const senzaLead: AuthUser = { ...member, moduleAccess: { leads: "none" } };

const LEAD = {
  id: "l1",
  name: "ACME",
  companyName: "ACME Srl",
  email: "info@acme.it",
  phone: null,
  source: "passaparola",
  status: "contacted",
  estimatedValue: 5000,
  currency: "EUR",
  notes: "Richiamare a settembre",
  convertedClientId: null,
  createdAt: new Date("2026-09-01T10:00:00Z"),
  updatedAt: new Date("2026-09-05T08:30:00Z"),
  deletedAt: null,
};

/** Il tool di nome `nome` come lo riceve un owner che può scrivere. */
function strumento(nome: string): AgentToolDef {
  const t = buildLeadTools(owner, true).find((x) => x.name === nome);
  if (!t) throw new Error(`tool ${nome} non trovato`);
  return t;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("buildLeadTools — offerta", () => {
  it("owner che scrive: letture e scritture", () => {
    expect(buildLeadTools(owner, true).map((t) => t.name)).toEqual([
      "lista_lead",
      "scheda_lead",
      "lead_da_ricontattare",
      "crea_lead",
      "aggiorna_lead",
      "converti_lead",
    ]);
  });

  it("senza il gate di scrittura restano solo le letture", () => {
    expect(buildLeadTools(owner, false).map((t) => t.name)).toEqual([
      "lista_lead",
      "scheda_lead",
      "lead_da_ricontattare",
    ]);
  });

  it("un member legge i lead ma non li gestisce, nemmeno potendo scrivere", () => {
    expect(buildLeadTools(member, true).map((t) => t.name)).toEqual([
      "lista_lead",
      "scheda_lead",
      "lead_da_ricontattare",
    ]);
  });

  it("chi non ha accesso al modulo lead non riceve nessun tool", () => {
    expect(buildLeadTools(senzaLead, true)).toEqual([]);
  });

  it("la classe di rischio segue la convenzione dei nomi, senza eccezioni", () => {
    for (const t of buildLeadTools(owner, true)) {
      const attesa = /^(crea_|aggiorna_|converti_)/.test(t.name) ? "write" : "read";
      expect(t.kind, t.name).toBe(attesa);
    }
  });
});

describe("lista_lead", () => {
  beforeEach(() => {
    vi.mocked(listLeads).mockResolvedValue({
      items: [
        {
          id: "l1",
          companyName: "ACME Srl",
          email: "info@acme.it",
          estimatedValue: 5000,
          status: "contacted",
          convertedClientId: null,
          createdAt: new Date("2026-09-01T10:00:00Z"),
        },
        {
          id: "l2",
          companyName: "Senza Dati Spa",
          email: null,
          estimatedValue: null,
          status: "new",
          convertedClientId: null,
          createdAt: new Date("2026-08-20T08:00:00Z"),
        },
      ],
      total: 7,
      page: 1,
      pageSize: 20,
    } as never);
  });

  it("il limite diventa la pagina richiesta al service", async () => {
    await strumento("lista_lead").execute({ status: "contacted", limit: 5 });

    expect(listLeads).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ status: "contacted", page: 1, pageSize: 5 }),
    );
  });

  it("riporta il totale e proietta righe compatte, senza chiavi vuote", async () => {
    const out = (await strumento("lista_lead").execute({})) as {
      totale: number;
      lead: Record<string, unknown>[];
    };

    expect(out.totale).toBe(7);
    expect(out.lead[0]).toEqual({
      id: "l1",
      azienda: "ACME Srl",
      stato: "contacted",
      creato: "2026-09-01",
      email: "info@acme.it",
      valoreStimato: 5000,
    });
    expect(out.lead[1]).toEqual({
      id: "l2",
      azienda: "Senza Dati Spa",
      stato: "new",
      creato: "2026-08-20",
    });
  });
});

describe("scheda_lead", () => {
  it("compone anagrafica e contatti in una chiamata sola", async () => {
    vi.mocked(getLead).mockResolvedValue(LEAD as never);
    vi.mocked(listLeadContacts).mockResolvedValue([
      { firstName: "Anna", lastName: "Bianchi", email: "a@acme.it", phone: null, role: "CTO" },
    ] as never);

    const out = (await strumento("scheda_lead").execute({ leadId: "l1" })) as Record<
      string,
      unknown
    >;

    expect(out.anagrafica).toEqual({
      id: "l1",
      azienda: "ACME Srl",
      referente: "ACME",
      stato: "contacted",
      email: "info@acme.it",
      telefono: null,
      fonte: "passaparola",
      valoreStimato: 5000,
      valuta: "EUR",
      creato: "2026-09-01",
    });
    expect(out.contatti).toEqual([
      { nome: "Anna Bianchi", email: "a@acme.it", telefono: null, ruolo: "CTO" },
    ]);
    expect(out).not.toHaveProperty("conversione");
  });

  it("su un lead già convertito riporta il cliente nato dalla conversione, con nome", async () => {
    vi.mocked(getLead).mockResolvedValue({
      ...LEAD,
      status: "won",
      convertedClientId: "c9",
    } as never);
    vi.mocked(listLeadContacts).mockResolvedValue([]);
    vi.mocked(getClient).mockResolvedValue({ id: "c9", name: "ACME Srl" } as never);

    const out = (await strumento("scheda_lead").execute({ leadId: "l1" })) as {
      conversione: { cliente: { id: string; nome: string | null } };
    };

    expect(out.conversione.cliente).toEqual({ id: "c9", nome: "ACME Srl" });
  });
});

describe("crea_lead", () => {
  it("inoltra i campi (contatti inclusi) all'actor e riporta il lead creato", async () => {
    vi.mocked(createLead).mockResolvedValue({ ...LEAD, status: "new" } as never);

    const out = (await strumento("crea_lead").execute({
      companyName: "ACME Srl",
      source: "passaparola",
      estimatedValue: "5000",
      contacts: [{ firstName: "Anna", role: "CTO" }],
    })) as { creato: { id: string; azienda: string; stato: string } };

    expect(createLead).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({
        companyName: "ACME Srl",
        // z.coerce.number(): il modello può passarlo come stringa.
        estimatedValue: 5000,
        contacts: [{ firstName: "Anna", role: "CTO" }],
      }),
    );
    expect(out.creato).toMatchObject({ id: "l1", azienda: "ACME Srl", stato: "new" });
  });
});

describe("aggiorna_lead", () => {
  beforeEach(() => {
    vi.mocked(getLead).mockResolvedValue(LEAD as never);
    vi.mocked(updateLead).mockResolvedValue({ ...LEAD, source: "fiera" } as never);
    vi.mocked(changeLeadStatus).mockResolvedValue({ ...LEAD, status: "quote_sent" } as never);
  });

  it("legge il lead e usa il suo updatedAt come token di concorrenza", async () => {
    // Anche se il modello prova a fornirlo, l'input schema non lo prevede:
    // l'unico expectedUpdatedAt che arriva al service è quello appena letto.
    await strumento("aggiorna_lead").execute({
      leadId: "l1",
      source: "fiera",
      expectedUpdatedAt: "1999-01-01",
    });

    expect(getLead).toHaveBeenCalledWith(owner, "l1");
    expect(updateLead).toHaveBeenCalledWith(owner, "l1", {
      source: "fiera",
      expectedUpdatedAt: LEAD.updatedAt,
    });
  });

  it("smista il cambio di stato su changeLeadStatus, fuori dall'update generico", async () => {
    await strumento("aggiorna_lead").execute({ leadId: "l1", status: "quote_sent" });

    expect(changeLeadStatus).toHaveBeenCalledWith(owner, "l1", { status: "quote_sent" });
    expect(updateLead).not.toHaveBeenCalled();
  });
});

describe("converti_lead", () => {
  it("restituisce il lead convertito e il cliente creato, in forma compatta", async () => {
    vi.mocked(convertLead).mockResolvedValue({
      lead: { ...LEAD, status: "won", convertedClientId: "c9" },
      client: { id: "c9", name: "ACME Srl" },
    } as never);

    const out = await strumento("converti_lead").execute({ leadId: "l1" });

    expect(convertLead).toHaveBeenCalledWith(owner, "l1");
    expect(out).toEqual({
      lead: { id: "l1", azienda: "ACME Srl", stato: "won", convertitoInCliente: "c9" },
      cliente: { id: "c9", nome: "ACME Srl" },
    });
  });
});
