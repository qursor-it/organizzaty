import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./dashboard.repository");

import * as dashboardRepo from "./dashboard.repository";
import { getTaskOverview, STALE_AFTER_DAYS } from "./dashboard.service";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };

/**
 * Riferimento fisso: metà pomeriggio del 18 agosto 2026 a Roma (UTC+2), così
 * "oggi" non dipende da quando gira la suite.
 */
const ADESSO = new Date("2026-08-18T14:00:00.000Z");
const GIORNO = 24 * 60 * 60 * 1000;

function task(over: Partial<dashboardRepo.TaskOverviewRecord> = {}) {
  return {
    id: "t1",
    code: "HUB-1",
    title: "Task",
    status: "in_progress",
    priority: "medium",
    dueDate: null,
    statusChangedAt: ADESSO,
    assignedToId: "o1",
    isPrivate: false,
    workspaceId: "w1",
    columnId: null,
    clientId: null,
    projectId: null,
    ...over,
  } as dashboardRepo.TaskOverviewRecord;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(dashboardRepo.myOpenTasks).mockResolvedValue([]);
  vi.mocked(dashboardRepo.othersWorkload).mockResolvedValue([]);
  vi.mocked(dashboardRepo.unassignedTasks).mockResolvedValue({ items: [], total: 0 });
  vi.mocked(dashboardRepo.taskLabels).mockResolvedValue({
    clients: new Map(),
    projects: new Map(),
    columns: new Map(),
  });
});

describe("getTaskOverview — divisione per urgenza", () => {
  // Un task per fascia, smistati in una chiamata sola. Per week/later si
  // usano le date di confine (settimo giorno dentro, ottavo fuori) invece di
  // date generiche: verificano anche il limite della fascia "week", non solo
  // l'appartenenza.
  it("ogni fascia riceve il suo task, coi confini della settimana esatti", async () => {
    vi.mocked(dashboardRepo.myOpenTasks).mockResolvedValue([
      task({ id: "scaduto", dueDate: new Date("2026-08-17T09:00:00.000Z") }),
      task({ id: "oggi", dueDate: new Date("2026-08-18T09:00:00.000Z") }),
      task({ id: "settimo", dueDate: new Date("2026-08-25T09:00:00.000Z") }),
      task({ id: "ottavo", dueDate: new Date("2026-08-26T09:00:00.000Z") }),
    ]);

    const o = await getTaskOverview(owner, ADESSO);

    expect(o.overdue.map((t) => t.id)).toEqual(["scaduto"]);
    expect(o.today.map((t) => t.id)).toEqual(["oggi"]);
    expect(o.week.map((t) => t.id)).toEqual(["settimo"]);
    expect(o.later.map((t) => t.id)).toEqual(["ottavo"]);
  });

  it("senza scadenza finisce tra i non datati", async () => {
    vi.mocked(dashboardRepo.myOpenTasks).mockResolvedValue([
      task({ id: "senzadata", dueDate: null }),
    ]);

    const o = await getTaskOverview(owner, ADESSO);

    expect(o.undated.map((t) => t.id)).toEqual(["senzadata"]);
  });

  it("i confini sono giornate italiane, non finestre di 24 ore", async () => {
    // 23:30 a Roma del 18 agosto = 21:30 UTC: è ancora oggi, non domani.
    // 00:30 a Roma del 18 = 22:30 UTC del 17: è già oggi, non in ritardo.
    vi.mocked(dashboardRepo.myOpenTasks).mockResolvedValue([
      task({ id: "tardissimo", dueDate: new Date("2026-08-18T21:30:00.000Z") }),
      task({ id: "prestissimo", dueDate: new Date("2026-08-17T22:30:00.000Z") }),
      task({ id: "ieri", dueDate: new Date("2026-08-17T21:30:00.000Z") }),
    ]);

    const o = await getTaskOverview(owner, ADESSO);

    expect(o.today.map((t) => t.id).sort()).toEqual(["prestissimo", "tardissimo"]);
    expect(o.overdue.map((t) => t.id)).toEqual(["ieri"]);
  });
});

describe("getTaskOverview — task fermi", () => {
  it("sono quelli che non cambiano colonna da oltre la soglia", async () => {
    vi.mocked(dashboardRepo.myOpenTasks).mockResolvedValue([
      task({ id: "fermo", statusChangedAt: new Date(ADESSO.getTime() - 20 * GIORNO) }),
      task({ id: "mosso", statusChangedAt: new Date(ADESSO.getTime() - 2 * GIORNO) }),
    ]);

    const o = await getTaskOverview(owner, ADESSO);

    expect(o.stale.map((t) => t.id)).toEqual(["fermo"]);
  });

  it("un task può essere insieme in ritardo e fermo: compare in entrambi", async () => {
    // Sono due domande diverse — "quando scadeva" e "da quanto non si muove" —
    // e un task che risponde male a tutte e due deve saltare all'occhio due volte.
    vi.mocked(dashboardRepo.myOpenTasks).mockResolvedValue([
      task({
        id: "doppio",
        dueDate: new Date("2026-08-01T09:00:00.000Z"),
        statusChangedAt: new Date(ADESSO.getTime() - 30 * GIORNO),
      }),
    ]);

    const o = await getTaskOverview(owner, ADESSO);

    expect(o.overdue.map((t) => t.id)).toEqual(["doppio"]);
    expect(o.stale.map((t) => t.id)).toEqual(["doppio"]);
  });

  it("i fermi sono ordinati dal più vecchio", async () => {
    vi.mocked(dashboardRepo.myOpenTasks).mockResolvedValue([
      task({ id: "dieci", statusChangedAt: new Date(ADESSO.getTime() - 10 * GIORNO) }),
      task({ id: "trenta", statusChangedAt: new Date(ADESSO.getTime() - 30 * GIORNO) }),
      task({ id: "venti", statusChangedAt: new Date(ADESSO.getTime() - 20 * GIORNO) }),
    ]);

    const o = await getTaskOverview(owner, ADESSO);

    expect(o.stale.map((t) => t.id)).toEqual(["trenta", "venti", "dieci"]);
  });

  it(`la soglia è ${STALE_AFTER_DAYS} giorni, come la barra di permanenza sulle card`, async () => {
    vi.mocked(dashboardRepo.myOpenTasks).mockResolvedValue([
      task({
        id: "appenaOltre",
        statusChangedAt: new Date(ADESSO.getTime() - (STALE_AFTER_DAYS + 1) * GIORNO),
      }),
      task({
        id: "appenaSotto",
        statusChangedAt: new Date(ADESSO.getTime() - (STALE_AFTER_DAYS - 1) * GIORNO),
      }),
    ]);

    const o = await getTaskOverview(owner, ADESSO);

    expect(o.stale.map((t) => t.id)).toEqual(["appenaOltre"]);
  });
});

describe("getTaskOverview — contorno", () => {
  it("risolve i nomi di cliente, progetto e colonna per le righe mostrate", async () => {
    vi.mocked(dashboardRepo.myOpenTasks).mockResolvedValue([
      task({ id: "conCliente", clientId: "c1", projectId: "p1", columnId: "k1" }),
    ]);
    vi.mocked(dashboardRepo.taskLabels).mockResolvedValue({
      clients: new Map([["c1", "ACME Srl"]]),
      projects: new Map([["p1", "Sito nuovo"]]),
      columns: new Map([["k1", "In test"]]),
    });

    const o = await getTaskOverview(owner, ADESSO);

    expect(o.undated[0].clientName).toBe("ACME Srl");
    expect(o.undated[0].projectName).toBe("Sito nuovo");
    expect(o.undated[0].columnName).toBe("In test");
  });

  it("lascia vuota la colonna per un task che non sta su nessuna board", async () => {
    vi.mocked(dashboardRepo.myOpenTasks).mockResolvedValue([task({ columnId: null })]);

    const o = await getTaskOverview(owner, ADESSO);

    expect(o.undated[0].columnName).toBeNull();
  });

  it("non inventa un nome se la colonna non è più risolvibile", async () => {
    vi.mocked(dashboardRepo.myOpenTasks).mockResolvedValue([task({ columnId: "sparita" })]);

    const o = await getTaskOverview(owner, ADESSO);

    expect(o.undated[0].columnName).toBeNull();
  });

  it("un id che non risolve resta nullo invece di mostrare l'id grezzo", async () => {
    vi.mocked(dashboardRepo.myOpenTasks).mockResolvedValue([
      task({ id: "orfano", clientId: "sparito" }),
    ]);

    const o = await getTaskOverview(owner, ADESSO);

    expect(o.undated[0].clientName).toBeNull();
  });

  it("chiede i nomi una volta sola, per i propri task e per quelli non assegnati", async () => {
    vi.mocked(dashboardRepo.myOpenTasks).mockResolvedValue([task({ id: "mio", clientId: "c1" })]);
    vi.mocked(dashboardRepo.unassignedTasks).mockResolvedValue({
      items: [task({ id: "libero", clientId: "c2", assignedToId: null })],
      total: 1,
    });

    await getTaskOverview(owner, ADESSO);

    expect(dashboardRepo.taskLabels).toHaveBeenCalledTimes(1);
    expect(vi.mocked(dashboardRepo.taskLabels).mock.calls[0][0].map((t) => t.id)).toEqual([
      "mio",
      "libero",
    ]);
  });

  it("mineTotal conta tutti i propri task aperti, non solo quelli in un gruppo", async () => {
    vi.mocked(dashboardRepo.myOpenTasks).mockResolvedValue([
      task({ id: "a", dueDate: new Date("2026-08-01T09:00:00.000Z") }),
      task({ id: "b", dueDate: null }),
      task({ id: "c", dueDate: new Date("2026-12-01T09:00:00.000Z") }),
    ]);

    expect((await getTaskOverview(owner, ADESSO)).mineTotal).toBe(3);
  });

  it("un utente disattivato non legge la dashboard", async () => {
    await expect(
      getTaskOverview({ id: "x", role: Role.member, isActive: false }, ADESSO),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("senza lettura sui task non legge niente e torna vuota", async () => {
    const o = await getTaskOverview({ id: "a9", role: Role.admin, isActive: true, moduleAccess: { tasks: "none" } }, ADESSO);
    expect(o.mineTotal).toBe(0);
    expect(o.unassigned).toEqual({ items: [], total: 0 });
    expect(dashboardRepo.myOpenTasks).not.toHaveBeenCalled();
  });
});
