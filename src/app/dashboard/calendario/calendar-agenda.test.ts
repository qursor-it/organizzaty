import { describe, expect, it } from "vitest";
import { groupEventsByDay, isDimmed } from "./calendar-agenda";
import type { BoardEvent } from "./calendar-board";

function ev(overrides: Partial<BoardEvent> & { id: string }): BoardEvent {
  return {
    title: "Evento",
    description: null,
    startAt: new Date("2026-09-01T09:00:00Z"),
    endAt: new Date("2026-09-01T10:00:00Z"),
    allDay: false,
    clientId: null,
    clientName: null,
    participantIds: [],
    externalGuestEmails: [],
    ...overrides,
  };
}

describe("isDimmed", () => {
  it.each<[string, Partial<BoardEvent>, boolean]>([
    ["nessun interessato: mai smorzato", { participantIds: [] }, false],
    [
      "utente fra gli interessati: non smorzato",
      { participantIds: ["u1", "u2"] },
      false,
    ],
    [
      "utente fuori dagli interessati: smorzato",
      { participantIds: ["u2", "u3"] },
      true,
    ],
    [
      "utente creatore ma non fra gli interessati: non smorzato",
      { participantIds: ["u2"], createdById: "u1" },
      false,
    ],
  ])("%s", (_label, overrides, expected) => {
    expect(isDimmed(ev({ id: "e1", ...overrides }), "u1")).toBe(expected);
  });
});

describe("groupEventsByDay", () => {
  it("raggruppa per giorno (fuso Rome) in ordine cronologico, sia fra i giorni sia al loro interno", () => {
    const early = ev({
      id: "a",
      startAt: new Date("2026-09-02T08:00:00Z"),
      endAt: new Date("2026-09-02T09:00:00Z"),
    });
    const late = ev({
      id: "b",
      startAt: new Date("2026-09-02T18:00:00Z"),
      endAt: new Date("2026-09-02T19:00:00Z"),
    });
    // Inserito per primo ma di un giorno precedente: deve comparire prima nel
    // risultato (le proposte, accodate agli eventi a monte, non devono finire
    // in fondo all'agenda a prescindere dalla loro data).
    const prevDay = ev({
      id: "c",
      startAt: new Date("2026-09-01T08:00:00Z"),
      endAt: new Date("2026-09-01T09:00:00Z"),
    });

    const groups = groupEventsByDay([late, early, prevDay]);

    expect(groups.map(([day]) => day)).toEqual(["2026-09-01", "2026-09-02"]);
    expect(groups[1][1].map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("nessun evento → nessun gruppo", () => {
    expect(groupEventsByDay([])).toEqual([]);
  });

  describe("espansione eventi multi-giorno", () => {
    it.each<
      [string, Partial<BoardEvent>, string[], Partial<Record<"isStart" | "isEnd" | "dayIndex" | "totalDays", unknown>>[]]
    >([
      [
        "evento di un solo giorno: nessuna espansione",
        {
          startAt: new Date("2026-09-04T13:00:00Z"),
          endAt: new Date("2026-09-04T14:00:00Z"),
        },
        ["2026-09-04"],
        [{ isStart: true, isEnd: true, dayIndex: 0, totalDays: 1 }],
      ],
      [
        "proposta: mai espansa anche se marcata isProposal",
        {
          startAt: new Date("2026-09-04T13:00:00Z"),
          endAt: new Date("2026-09-04T14:00:00Z"),
          isProposal: true,
        },
        ["2026-09-04"],
        [{ isStart: true, isEnd: true, dayIndex: 0, totalDays: 1 }],
      ],
      [
        "evento di 3 giorni: compare su 3 chiavi con metadati corretti",
        {
          startAt: new Date("2026-09-04T13:00:00Z"), // ven 4
          endAt: new Date("2026-09-06T17:00:00Z"), // dom 6
        },
        ["2026-09-04", "2026-09-05", "2026-09-06"],
        [
          { isStart: true, isEnd: false, dayIndex: 0, totalDays: 3 },
          { isStart: false, isEnd: false, dayIndex: 1, totalDays: 3 },
          { isStart: false, isEnd: true, dayIndex: 2, totalDays: 3 },
        ],
      ],
    ])("%s", (_label, overrides, expectedKeys, expectedMeta) => {
      const groups = groupEventsByDay([ev({ id: "e1", ...overrides })]);
      expect(groups.map(([day]) => day)).toEqual(expectedKeys);
      groups.forEach(([, dayEvents], i) => {
        expect(dayEvents).toHaveLength(1);
        expect(dayEvents[0]).toMatchObject({ id: "e1", ...expectedMeta[i] });
      });
    });

    it("evento con endAt precedente a startAt: trattato come un solo giorno (difensivo)", () => {
      const groups = groupEventsByDay([
        ev({
          id: "e1",
          startAt: new Date("2026-09-04T13:00:00Z"),
          endAt: new Date("2026-09-01T09:00:00Z"),
        }),
      ]);
      expect(groups.map(([day]) => day)).toEqual(["2026-09-04"]);
      expect(groups[0][1][0]).toMatchObject({ isStart: true, isEnd: true, totalDays: 1 });
    });

    it("evento con estensione abnorme (dati corrotti): troncato al limite difensivo di 60 giorni", () => {
      const groups = groupEventsByDay([
        ev({
          id: "e1",
          startAt: new Date("2026-01-01T09:00:00Z"),
          endAt: new Date("2026-12-31T18:00:00Z"), // ben oltre il limite
        }),
      ]);
      expect(groups).toHaveLength(60);
      const last = groups[groups.length - 1][1][0];
      expect(last).toMatchObject({ dayIndex: 59, totalDays: 60, isEnd: false });
    });

    it("ordinamento nel giorno: occorrenze 'a fascia' (tutto il giorno + continuazioni) prima, poi quelle a orario per orario di inizio", () => {
      // "b" è tutto il giorno il giorno 5, quindi finisce nella fascia.
      const allDayOnDay5 = ev({
        id: "b",
        title: "Fiera",
        startAt: new Date("2026-09-05T00:00:00Z"),
        endAt: new Date("2026-09-05T20:00:00Z"),
        allDay: true,
      });
      // "a" è un evento a orario che parte il 4 e finisce il 6: il 5 è un
      // giorno di continuazione (fascia), anche se il suo "startAt" originale
      // (ven 4, 08:00) precede cronologicamente l'evento "c" del 5 mattina.
      const spanning = ev({
        id: "a",
        title: "Trasferta",
        startAt: new Date("2026-09-04T08:00:00Z"),
        endAt: new Date("2026-09-06T17:00:00Z"),
      });
      // "c" è un evento a orario di un solo giorno (5), quindi ha un orario
      // proprio del giorno e va dopo la fascia, indipendentemente dal fatto
      // che il suo startAt sia più tardo di quello di "a".
      const timedOnDay5 = ev({
        id: "c",
        title: "Call cliente",
        startAt: new Date("2026-09-05T09:00:00Z"),
        endAt: new Date("2026-09-05T09:30:00Z"),
      });

      const groups = groupEventsByDay([timedOnDay5, allDayOnDay5, spanning]);
      const day5 = groups.find(([day]) => day === "2026-09-05")?.[1] ?? [];

      // Fascia (allDay + continuazione), ordinata per startAt originale
      // ("a" parte il 4, prima di "b" che parte il 5): poi l'evento a orario.
      expect(day5.map((e) => e.id)).toEqual(["a", "b", "c"]);
    });
  });
});
