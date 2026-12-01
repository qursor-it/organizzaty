import { describe, expect, it } from "vitest";
import {
  applyStart,
  collapseToSingleDay,
  dayCount,
  isMultiDay,
  type WhenValue,
} from "./when-field";

function when(start: string, end: string, allDay = false): WhenValue {
  return { start, end, allDay };
}

describe("isMultiDay / dayCount", () => {
  it.each([
    {
      label: "stesso giorno",
      start: "2026-09-04T10:00",
      end: "2026-09-04T18:00",
      multiDay: false,
      days: 1,
    },
    {
      label: "intervallo di 3 giorni (fine = inizio + 2)",
      start: "2026-09-04T10:00",
      end: "2026-09-06T18:00",
      multiDay: true,
      days: 3,
    },
  ])("$label → isMultiDay=$multiDay, dayCount=$days", ({ start, end, multiDay, days }) => {
    const v = when(start, end);
    expect(isMultiDay(v)).toBe(multiDay);
    expect(dayCount(v)).toBe(days);
  });
});

describe("collapseToSingleDay (scegliere una data di fine ≤ inizio torna a un giorno)", () => {
  it("collapseToSingleDay riporta la fine sul giorno di inizio quando l'ora resta valida", () => {
    const v = when("2026-09-04T10:00", "2026-09-06T18:00");
    const collapsed = collapseToSingleDay(v);
    expect(collapsed.end).toBe("2026-09-04T18:00");
    expect(isMultiDay(collapsed)).toBe(false);
  });

  it("collapseToSingleDay applica la guardia (+1h) quando l'ora di fine finirebbe ≤ inizio", () => {
    const v = when("2026-09-04T14:00", "2026-09-06T09:00");
    const collapsed = collapseToSingleDay(v);
    expect(collapsed.end).toBe("2026-09-04T15:00");
    expect(isMultiDay(collapsed)).toBe(false);
  });

  it("collapseToSingleDay applica la guardia anche quando l'ora di fine coincide con l'inizio", () => {
    const v = when("2026-09-04T14:00", "2026-09-06T14:00");
    const collapsed = collapseToSingleDay(v);
    expect(collapsed.end).toBe("2026-09-04T15:00");
  });
});

describe("applyStart: l'inizio trascina la fine mantenendo la durata", () => {
  it("cambiando l'inizio (single-day), la fine segue mantenendo la stessa durata", () => {
    const v = when("2026-09-04T10:00", "2026-09-04T11:30"); // 90 min
    const next = applyStart(v, "2026-09-04T14:00");
    expect(next.start).toBe("2026-09-04T14:00");
    expect(next.end).toBe("2026-09-04T15:30");
  });

  it("cambiando la data di inizio (multi-day), lo span in giorni resta lo stesso", () => {
    const v = when("2026-09-04T10:00", "2026-09-06T10:00"); // span di 2 giorni
    const next = applyStart(v, "2026-09-10T10:00");
    expect(next.end).toBe("2026-09-12T10:00");
  });

  it("con una durata attuale non positiva, usa il default di 1h", () => {
    const v = when("2026-09-04T10:00", "2026-09-04T09:00"); // stato incoerente: fine prima dell'inizio
    const next = applyStart(v, "2026-09-04T08:00");
    expect(next.end).toBe("2026-09-04T09:00");
  });
});
