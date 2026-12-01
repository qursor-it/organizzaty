import { describe, it, expect, vi, beforeEach } from "vitest";
import { CallProposalStatus, Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";

vi.mock("@/modules/call-proposals/call-proposal.service");
vi.mock("@/modules/clients/client.service");
vi.mock("@/modules/projects/project.service");

import {
  cancelProposal,
  confirmSlot,
  createProposal,
  getProposal,
  listProposals,
} from "@/modules/call-proposals/call-proposal.service";
import { listClientOptions } from "@/modules/clients/client.service";
import { listProjectOptions } from "@/modules/projects/project.service";
import type { AgentToolDef } from "./agent.toolkit";
import { buildProposteTools } from "./agent.tools.proposte";

/**
 * Gruppo proposte di call: service mockati, nessun LLM. Si verifica cosa
 * viene offerto a chi, la forma delle proiezioni (publicToken escluso) e la
 * traduzione degli orari italiani. L'involucro degli errori
 * (`conErroriDidattici`) è coperto centralmente in agent.test.ts.
 */

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const senzaProposte: AuthUser = {
  id: "m1",
  role: Role.member,
  isActive: true,
  moduleAccess: { call_proposals: "none" },
};

function toolByName(tools: AgentToolDef[], name: string): AgentToolDef {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`tool ${name} non trovato`);
  return t;
}

/** Orari in UTC: 13:00Z e 08:00Z di luglio = 15:00 e 10:00 a Roma (CEST). */
const SLOT = [
  {
    id: "s1",
    startAt: new Date("2026-07-15T13:00:00Z"),
    endAt: new Date("2026-07-15T14:00:00Z"),
    voterUserIds: ["o1", "u2"],
  },
  {
    id: "s2",
    startAt: new Date("2026-07-16T08:00:00Z"),
    endAt: new Date("2026-07-16T09:00:00Z"),
    voterUserIds: [],
  },
];

const TOKEN_SEGRETO = "token-da-non-mostrare-mai";

function proposta(over: Record<string, unknown> = {}) {
  return {
    id: "p1",
    title: "Call di allineamento",
    description: null,
    clientId: "c1",
    status: CallProposalStatus.pending,
    invitedUserIds: ["o1"],
    externalGuestEmails: [],
    publicToken: TOKEN_SEGRETO,
    externalSelectedSlotIds: ["s2"],
    externalDeclinedAt: null,
    confirmedSlotId: null,
    confirmedEventId: null,
    createdById: "o1",
    createdAt: new Date("2026-07-01T10:00:00Z"),
    updatedAt: new Date("2026-07-01T10:00:00Z"),
    deletedAt: null,
    slots: SLOT,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listClientOptions).mockResolvedValue([{ id: "c1", name: "ACME Srl" }]);
  vi.mocked(listProjectOptions).mockResolvedValue([]);
});

describe("buildProposteTools — gate di offerta", () => {
  it("senza accesso al modulo proposte non offre nessun tool", () => {
    expect(buildProposteTools(senzaProposte, true)).toEqual([]);
  });

  it("in sola lettura offre solo la lista", () => {
    expect(buildProposteTools(owner, false).map((t) => t.name)).toEqual(["lista_proposte_call"]);
  });

  it("con la scrittura offre il gruppo completo, con le classi di rischio giuste", () => {
    expect(buildProposteTools(owner, true).map((t) => [t.name, t.kind])).toEqual([
      ["lista_proposte_call", "read"],
      ["crea_proposta_call", "write"],
      ["conferma_slot", "write"],
      ["annulla_proposta_call", "write"],
    ]);
  });
});

describe("lista_proposte_call", () => {
  it("proietta stato, cliente, orari italiani e voti — mai il publicToken", async () => {
    vi.mocked(listProposals).mockResolvedValue({
      items: [proposta()] as never,
      total: 3,
      page: 1,
      pageSize: 20,
    });

    const out = (await toolByName(
      buildProposteTools(owner, false),
      "lista_proposte_call",
    ).execute({})) as { totale: number; proposte: Record<string, unknown>[] };

    expect(out.totale).toBe(3);
    expect(out.proposte[0]).toEqual({
      id: "p1",
      titolo: "Call di allineamento",
      stato: "pending",
      cliente: "ACME Srl",
      // Del link pubblico si riporta solo che esiste.
      condivisaEsternamente: true,
      rifiutataDalDestinatario: false,
      slot: [
        {
          id: "s1",
          inizio: "2026-07-15 15:00",
          fine: "2026-07-15 16:00",
          disponibili: 2,
          sceltoDalDestinatario: false,
        },
        {
          id: "s2",
          inizio: "2026-07-16 10:00",
          fine: "2026-07-16 11:00",
          disponibili: 0,
          sceltoDalDestinatario: true,
        },
      ],
    });
    expect(JSON.stringify(out)).not.toContain(TOKEN_SEGRETO);
  });
});

describe("crea_proposta_call", () => {
  beforeEach(() => {
    vi.mocked(createProposal).mockResolvedValue(proposta() as never);
  });

  it("converte gli orari italiani in UTC e risolve 'me' tra gli interessati", async () => {
    const out = (await toolByName(buildProposteTools(owner, true), "crea_proposta_call").execute({
      title: "Call di allineamento",
      invitedUserIds: ["me", "o1"],
      slots: [{ startAt: "2026-07-15 15:00", endAt: "2026-07-15 16:00" }],
    })) as { creata: Record<string, unknown> };

    expect(createProposal).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({
        invitedUserIds: ["o1"],
        slots: [
          {
            startAt: new Date("2026-07-15T13:00:00.000Z"),
            endAt: new Date("2026-07-15T14:00:00.000Z"),
          },
        ],
      }),
    );
    expect(out.creata).toEqual({
      id: "p1",
      titolo: "Call di allineamento",
      stato: "pending",
      condivisaEsternamente: true,
      slot: [
        { id: "s1", inizio: "2026-07-15 15:00", fine: "2026-07-15 16:00" },
        { id: "s2", inizio: "2026-07-16 10:00", fine: "2026-07-16 11:00" },
      ],
    });
  });

  it("uno slot con la fine prima dell'inizio non arriva al service", async () => {
    const out = (await toolByName(buildProposteTools(owner, true), "crea_proposta_call").execute({
      title: "Al contrario",
      slots: [{ startAt: "2026-07-15 16:00", endAt: "2026-07-15 15:00" }],
    })) as { errore: string };

    expect(out.errore).toContain("VALIDATION_ERROR");
    expect(createProposal).not.toHaveBeenCalled();
  });
});

describe("conferma_slot", () => {
  it("riporta l'evento nato dalla conferma, con l'orario italiano dello slot", async () => {
    vi.mocked(confirmSlot).mockResolvedValue(
      proposta({
        status: CallProposalStatus.confirmed,
        confirmedSlotId: "s1",
        confirmedEventId: "ev1",
      }) as never,
    );

    const out = (await toolByName(buildProposteTools(owner, true), "conferma_slot").execute({
      proposalId: "p1",
      slotId: "s1",
    })) as Record<string, unknown>;

    expect(confirmSlot).toHaveBeenCalledWith(owner, "p1", { slotId: "s1" });
    expect(out).toEqual({
      confermata: { id: "p1", titolo: "Call di allineamento", stato: "confirmed" },
      eventoCreato: {
        id: "ev1",
        titolo: "Call di allineamento",
        inizio: "2026-07-15 15:00",
        fine: "2026-07-15 16:00",
      },
    });
  });
});

describe("annulla_proposta_call", () => {
  it("legge il titolo prima di annullare e lo riporta", async () => {
    vi.mocked(getProposal).mockResolvedValue(proposta() as never);

    const out = (await toolByName(
      buildProposteTools(owner, true),
      "annulla_proposta_call",
    ).execute({ proposalId: "p1" })) as { annullata: Record<string, unknown> };

    expect(getProposal).toHaveBeenCalledWith(owner, "p1");
    expect(cancelProposal).toHaveBeenCalledWith(owner, "p1");
    expect(out.annullata).toEqual({ id: "p1", titolo: "Call di allineamento" });
  });
});
