import { describe, it, expect, vi, beforeEach } from "vitest";
import { ParticipantStatus, Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";

vi.mock("@/modules/calendar/calendar.service");
vi.mock("@/modules/clients/client.service");
vi.mock("@/modules/projects/project.service");
vi.mock("@/modules/leads/lead.service");
vi.mock("@/modules/users/user.service");

import {
  createEvent,
  getEvent,
  listEvents,
  respondToEvent,
  updateEvent,
} from "@/modules/calendar/calendar.service";
import { listClientOptions } from "@/modules/clients/client.service";
import { getLead } from "@/modules/leads/lead.service";
import { listProjectOptions } from "@/modules/projects/project.service";
import { resolveUserNames } from "@/modules/users/user.service";
import type { AgentToolDef } from "./agent.toolkit";
import { buildCalendarioTools, oraItaliana, oraItalianaToUtc } from "./agent.tools.calendario";

/**
 * Gruppo calendario del registro tool: TypeScript puro, esercitato senza LLM.
 * I service sono mockati — la loro logica (permessi, notifiche, timeline) ha
 * già i suoi test; qui si verifica l'adattatore: cosa viene offerto a chi, il
 * contratto di fuso e la forma delle proiezioni. L'involucro degli errori
 * (`conErroriDidattici`) è coperto centralmente in agent.test.ts.
 */

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const senzaCalendario: AuthUser = {
  id: "m1",
  role: Role.member,
  isActive: true,
  moduleAccess: { calendar: "none" },
};

function toolByName(tools: AgentToolDef[], name: string): AgentToolDef {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`tool ${name} non trovato`);
  return t;
}

/** 13:00Z di luglio = 15:00 a Roma (CEST): la proiezione deve dire 15:00. */
function evento(over: Record<string, unknown> = {}) {
  return {
    id: "e1",
    title: "Call con ACME",
    description: "Punto settimanale",
    startAt: new Date("2026-07-15T13:00:00Z"),
    endAt: new Date("2026-07-15T14:00:00Z"),
    allDay: false,
    clientId: "c1",
    leadId: null,
    projectId: null,
    externalGuestEmails: ["capo@acme.it"],
    createdById: "o1",
    createdAt: new Date("2026-07-01T10:00:00Z"),
    updatedAt: new Date("2026-07-01T10:00:00Z"),
    deletedAt: null,
    participants: [{ id: "pa1", userId: "u2", status: ParticipantStatus.accepted }],
    ...over,
  };
}

const UTENTI = [
  { id: "o1", name: "Bea Owner", googleCalendarEmail: null },
  { id: "u2", name: "Carlo Rossi", googleCalendarEmail: null },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listClientOptions).mockResolvedValue([{ id: "c1", name: "ACME Srl" }]);
  vi.mocked(listProjectOptions).mockResolvedValue([]);
  vi.mocked(resolveUserNames).mockResolvedValue(
    new Map(UTENTI.map((u) => [u.id, u.name])),
  );
  vi.mocked(listEvents).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
});

describe("buildCalendarioTools — gate di offerta", () => {
  it("senza accesso al modulo calendario non offre nessun tool", () => {
    expect(buildCalendarioTools(senzaCalendario, true)).toEqual([]);
  });

  it("in sola lettura offre solo le letture", () => {
    expect(buildCalendarioTools(owner, false).map((t) => t.name)).toEqual([
      "lista_eventi",
      "leggi_evento",
    ]);
  });

  it("con la scrittura offre il gruppo completo, con le classi di rischio giuste", () => {
    expect(buildCalendarioTools(owner, true).map((t) => [t.name, t.kind])).toEqual([
      ["lista_eventi", "read"],
      ["leggi_evento", "read"],
      ["crea_evento", "write"],
      ["aggiorna_evento", "write"],
      ["rispondi_evento", "write"],
    ]);
  });
});

describe("orari — ora di parete italiana ↔ istante UTC", () => {
  // Offset scritti a mano, non derivati dal codice sotto test: è il punto in
  // cui CET/CEST deve risolversi da sé, senza offset fisso.
  it.each([
    ["inverno CET (+1)", "2026-01-15 09:00", "2026-01-15T08:00:00.000Z"],
    ["estate CEST (+2)", "2026-07-15 09:00", "2026-07-15T07:00:00.000Z"],
  ])("%s: andata e ritorno conservano l'orario italiano", (_caso, parete, istante) => {
    expect(oraItalianaToUtc(parete).toISOString()).toBe(istante);
    expect(oraItaliana(new Date(istante))).toBe(parete);
  });
});

describe("lista_eventi", () => {
  it("proietta gli eventi con orari italiani e nomi, non con gli id", async () => {
    vi.mocked(listEvents).mockResolvedValue({
      items: [evento()] as never,
      total: 7,
      page: 1,
      pageSize: 20,
    });

    const out = (await toolByName(buildCalendarioTools(owner, false), "lista_eventi").execute(
      { from: "2026-07-01", to: "2026-07-31" },
    )) as { totale: number; eventi: Record<string, unknown>[] };

    expect(out.totale).toBe(7);
    expect(out.eventi[0]).toEqual({
      id: "e1",
      titolo: "Call con ACME",
      inizio: "2026-07-15 15:00",
      fine: "2026-07-15 16:00",
      tuttoIlGiorno: false,
      cliente: "ACME Srl",
      progetto: null,
      partecipanti: ["Carlo Rossi"],
    });
  });

  it("senza filtri interroga da oggi (giorno italiano) a +14 giorni", async () => {
    vi.useFakeTimers();
    try {
      // 00:30 del 16 luglio a Roma: in UTC è ancora il 15, ma "oggi" per
      // l'utente è il 16 — la finestra deve partire da lì.
      vi.setSystemTime(new Date("2026-07-15T22:30:00Z"));

      const out = (await toolByName(
        buildCalendarioTools(owner, false),
        "lista_eventi",
      ).execute({})) as { finestra: { dal: string; al: string } };

      expect(listEvents).toHaveBeenCalledWith(
        owner,
        expect.objectContaining({
          from: new Date("2026-07-15T22:00:00.000Z"),
          to: new Date("2026-07-30T21:59:00.000Z"),
        }),
      );
      expect(out.finestra).toEqual({ dal: "2026-07-16", al: "2026-07-30" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("con molti partecipanti elenca i primi e conta i restanti", async () => {
    const molti = Array.from({ length: 8 }, (_, i) => ({
      id: `pa${i}`,
      userId: `u${i}`,
      status: ParticipantStatus.invited,
    }));
    vi.mocked(resolveUserNames).mockResolvedValue(
      new Map(molti.map((p) => [p.userId, `Utente ${p.userId}`])),
    );
    vi.mocked(listEvents).mockResolvedValue({
      items: [evento({ participants: molti })] as never,
      total: 1,
      page: 1,
      pageSize: 20,
    });

    const out = (await toolByName(buildCalendarioTools(owner, false), "lista_eventi").execute(
      {},
    )) as { eventi: { partecipanti: string[]; altriPartecipanti?: number }[] };

    expect(out.eventi[0].partecipanti).toHaveLength(6);
    expect(out.eventi[0].altriPartecipanti).toBe(2);
  });
});

describe("leggi_evento", () => {
  it("riporta risposte dei partecipanti, ospiti esterni e collegamenti", async () => {
    vi.mocked(getEvent).mockResolvedValue(
      evento({
        leadId: "l1",
        participants: [
          { id: "pa1", userId: "u2", status: ParticipantStatus.accepted },
          { id: "pa2", userId: "o1", status: ParticipantStatus.invited },
        ],
      }) as never,
    );
    vi.mocked(getLead).mockResolvedValue({ id: "l1", name: "Mario", companyName: "Lead Spa" } as never);

    const out = (await toolByName(buildCalendarioTools(owner, false), "leggi_evento").execute({
      eventId: "e1",
    })) as Record<string, unknown>;

    expect(out).toMatchObject({
      titolo: "Call con ACME",
      descrizione: "Punto settimanale",
      inizio: "2026-07-15 15:00",
      fine: "2026-07-15 16:00",
      partecipanti: [
        { nome: "Carlo Rossi", risposta: "accepted" },
        { nome: "Bea Owner", risposta: "invited" },
      ],
      ospitiEsterni: ["capo@acme.it"],
      collegamenti: { cliente: "ACME Srl", progetto: null, lead: "Lead Spa" },
      creatoDa: "Bea Owner",
    });
  });
});

describe("scritture", () => {
  beforeEach(() => {
    vi.mocked(createEvent).mockResolvedValue(evento() as never);
    vi.mocked(updateEvent).mockResolvedValue(evento() as never);
    vi.mocked(getEvent).mockResolvedValue(evento() as never);
  });

  it("crea_evento manda al service istanti UTC, non le stringhe di parete", async () => {
    const out = (await toolByName(buildCalendarioTools(owner, true), "crea_evento").execute({
      title: "Call con ACME",
      startAt: "2026-07-15 15:00",
      endAt: "2026-07-15 16:00",
    })) as { creato: Record<string, unknown> };

    expect(createEvent).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({
        startAt: new Date("2026-07-15T13:00:00.000Z"),
        endAt: new Date("2026-07-15T14:00:00.000Z"),
      }),
    );
    expect(out.creato).toEqual({
      id: "e1",
      titolo: "Call con ACME",
      inizio: "2026-07-15 15:00",
      fine: "2026-07-15 16:00",
    });
  });

  it("crea_evento risolve 'me' tra i partecipanti senza duplicare l'attore", async () => {
    await toolByName(buildCalendarioTools(owner, true), "crea_evento").execute({
      title: "Riunione interna",
      startAt: "2026-07-15 15:00",
      endAt: "2026-07-15 16:00",
      participantIds: ["me", "o1", "u2"],
    });

    expect(createEvent).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ participantIds: ["o1", "u2"] }),
    );
  });

  it("crea_evento con la fine prima dell'inizio non arriva al service", async () => {
    const out = (await toolByName(buildCalendarioTools(owner, true), "crea_evento").execute({
      title: "Al contrario",
      startAt: "2026-07-15 16:00",
      endAt: "2026-07-15 15:00",
    })) as { errore: string };

    expect(out.errore).toContain("VALIDATION_ERROR");
    expect(createEvent).not.toHaveBeenCalled();
  });

  it("aggiorna_evento passa solo i campi ricevuti, con gli orari convertiti", async () => {
    await toolByName(buildCalendarioTools(owner, true), "aggiorna_evento").execute({
      eventId: "e1",
      startAt: "2026-07-16 09:00",
      endAt: "2026-07-16 10:00",
    });

    expect(updateEvent).toHaveBeenCalledWith(owner, "e1", {
      startAt: new Date("2026-07-16T07:00:00.000Z"),
      endAt: new Date("2026-07-16T08:00:00.000Z"),
      participantIds: undefined,
      title: undefined,
      description: undefined,
      allDay: undefined,
      clientId: undefined,
      leadId: undefined,
      projectId: undefined,
      externalGuestEmails: undefined,
    });
  });

  it("rispondi_evento imposta la risposta dell'utente corrente", async () => {
    const out = (await toolByName(buildCalendarioTools(owner, true), "rispondi_evento").execute({
      eventId: "e1",
      risposta: "accepted",
    })) as { risposta: Record<string, unknown> };

    expect(respondToEvent).toHaveBeenCalledWith(owner, "e1", "accepted");
    expect(out.risposta).toEqual({
      evento: "Call con ACME",
      inizio: "2026-07-15 15:00",
      stato: "accepted",
    });
  });

  it("rispondi_evento non accetta 'invited': non è una risposta", async () => {
    const out = (await toolByName(buildCalendarioTools(owner, true), "rispondi_evento").execute({
      eventId: "e1",
      risposta: "invited",
    })) as { errore: string };

    expect(out.errore).toContain("VALIDATION_ERROR");
    expect(respondToEvent).not.toHaveBeenCalled();
  });

});
