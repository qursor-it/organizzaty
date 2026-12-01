import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";

vi.mock("@/modules/dashboard/dashboard.service");
vi.mock("@/modules/forecast/forecast.service");
vi.mock("@/modules/timeline/timeline.service");

import { getOverview } from "@/modules/dashboard/dashboard.service";
import { getForecast } from "@/modules/forecast/forecast.service";
import { getClientTimeline } from "@/modules/timeline/timeline.service";
import { buildVisioneTools } from "./agent.tools.visione";
import type { AgentToolDef } from "./agent.toolkit";

/**
 * Viste aggregate: i service (mockati) decidono già cosa l'attore può vedere.
 * Qui si verifica l'adattatore — chi riceve quali tool e come vengono
 * proiettati i blocchi, negati compresi.
 */

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function toolByName(tools: AgentToolDef[], name: string): AgentToolDef {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`tool ${name} non trovato`);
  return t;
}

/** Overview di un utente senza accesso ai moduli economici. */
const OVERVIEW_SENZA_ECONOMIA = {
  economics: null,
  pipeline: null,
  trend: null,
  leadFlow: null,
  leadFunnel: null,
  work: { myOpenTasks: 4, activeProjects: 2, projectsByStatus: [] },
  counters: null,
  staleTasks: { mine: [{ id: "t1" }], all: [{ id: "t1" }, { id: "t2" }] },
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("buildVisioneTools — offerta", () => {
  it("il quadro generale è per tutti; previsione e timeline seguono i moduli sorgente", () => {
    // Default member: forecast "none" (niente previsione), clients "read" (sì timeline).
    const senzaClienti: AuthUser = { ...member, moduleAccess: { clients: "none" } };

    expect(buildVisioneTools(owner).map((t) => t.name)).toEqual([
      "quadro_generale",
      "previsione_finanziaria",
      "timeline_cliente",
    ]);
    expect(buildVisioneTools(member).map((t) => t.name)).toEqual([
      "quadro_generale",
      "timeline_cliente",
    ]);
    expect(buildVisioneTools(senzaClienti).map((t) => t.name)).toEqual([
      "quadro_generale",
    ]);
  });
});

describe("quadro_generale", () => {
  it("i blocchi che i permessi negano diventano 'non accessibile'", async () => {
    vi.mocked(getOverview).mockResolvedValue(OVERVIEW_SENZA_ECONOMIA as never);

    const out = (await toolByName(buildVisioneTools(member), "quadro_generale").execute(
      {},
    )) as Record<string, unknown>;

    expect(out.economia).toBe("non accessibile");
    expect(out.pipeline).toBe("non accessibile");
    expect(out.trendUltimiMesi).toBe("non accessibile");
    expect(out.scadenze).toBe("non accessibile");
    // Il lavoro non è un dato economico: c'è comunque, e già contato.
    expect(out.lavoro).toEqual({
      taskApertiMiei: 4,
      progettiAttivi: 2,
      taskFermi: { miei: 1, tutti: 2 },
    });
  });

  it("del trend mensile tiene solo gli ultimi 3 mesi", async () => {
    vi.mocked(getOverview).mockResolvedValue({
      ...OVERVIEW_SENZA_ECONOMIA,
      economics: { cashedIn: 10, outstanding: 5, accountsBalance: 3, totalExpenses: 2 },
      trend: Array.from({ length: 12 }, (_, i) => ({
        month: `2026-${String(i + 1).padStart(2, "0")}`,
        incassi: i,
        spese: 0,
      })),
    } as never);

    const out = (await toolByName(buildVisioneTools(owner), "quadro_generale").execute(
      {},
    )) as { trendUltimiMesi: { mese: string }[]; economia: { incassato: number } };

    expect(out.trendUltimiMesi.map((m) => m.mese)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(out.economia.incassato).toBe(10);
  });
});

describe("previsione_finanziaria", () => {
  it("traduce `mesi` nel parametro del service e proietta il mese compatto", async () => {
    vi.mocked(getForecast).mockResolvedValue({
      startingBalance: 1000,
      months: [
        {
          month: "2026-10",
          startBalance: 1000,
          inflows: 500,
          outflows: 700,
          endBalance: 800,
          negative: false,
        },
      ],
    });

    const out = (await toolByName(
      buildVisioneTools(owner),
      "previsione_finanziaria",
    ).execute({ mesi: 12 })) as { saldoIniziale: number; mesi: Record<string, unknown>[] };

    expect(getForecast).toHaveBeenCalledWith(owner, { months: 12 });
    expect(out.saldoIniziale).toBe(1000);
    expect(out.mesi[0]).toEqual({
      mese: "2026-10",
      entratePreviste: 500,
      uscitePreviste: 700,
      saldoFineMese: 800,
      negativo: false,
    });
  });
});

describe("timeline_cliente", () => {
  it("taglia al limite richiesto, riporta il totale vero e tronca i dettagli", async () => {
    vi.mocked(getClientTimeline).mockResolvedValue(
      Array.from({ length: 5 }, (_, i) => ({
        id: `e${i}`,
        entityType: "Note",
        entityId: `n${i}`,
        clientId: "c1",
        type: "note_created",
        title: `Evento ${i}`,
        description: "x".repeat(250),
        occurredAt: new Date("2026-09-01T10:30:00Z"),
        createdById: "u1",
        createdByName: "Anna",
      })),
    );

    const out = (await toolByName(buildVisioneTools(owner), "timeline_cliente").execute({
      clientId: "c1",
      limit: 2,
    })) as {
      totale: number;
      eventi: { quando: string; dettaglio: string; autore: string }[];
    };

    expect(getClientTimeline).toHaveBeenCalledWith(owner, "c1");
    expect(out.totale).toBe(5);
    expect(out.eventi).toHaveLength(2);
    expect(out.eventi[0].quando).toBe("2026-09-01 12:30");
    expect(out.eventi[0].dettaglio).toBe(`${"x".repeat(200)}…`);
    expect(out.eventi[0].autore).toBe("Anna");
  });
});
