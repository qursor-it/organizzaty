import { describe, expect, it } from "vitest";
import type { ActivityItem, AgendaEvent } from "@/modules/activities/activity.types";
import { dayRows, reminderFromPreset } from "./agenda";

const activity = (id: string, time: string | null) => ({ id, time }) as ActivityItem;
const event = (id: string, startAt: string, endAt: string, allDay = false) =>
  ({ id, startAt: new Date(startAt), endAt: new Date(endAt), allDay }) as AgendaEvent;

describe("dayRows", () => {
  it("tutto il giorno e iniziati prima in cima, poi per orario, in fondo le senza orario", () => {
    const rows = dayRows({
      key: "2026-11-06",
      activities: [activity("libera-1", null), activity("alle-11", "11:00"), activity("libera-2", null)],
      events: [
        event("call-15", "2026-11-06T14:00:00Z", "2026-11-06T15:00:00Z"),
        event("standup-930", "2026-11-06T08:30:00Z", "2026-11-06T09:00:00Z"),
        event("fiera", "2026-11-05T23:00:00Z", "2026-11-06T22:59:00Z", true),
        event("da-ieri", "2026-11-05T20:00:00Z", "2026-11-06T09:00:00Z"),
      ],
    });
    expect(rows.map((r) => (r.kind === "event" ? r.event.id : r.activity.id))).toEqual([
      "fiera",
      "da-ieri",
      "standup-930",
      "alle-11",
      "call-15",
      "libera-1",
      "libera-2",
    ]);
  });
});

describe("reminderFromPreset", () => {
  it.each([
    ["at", "2026-11-07", "15:00", "2026-11-07T15:00"],
    ["15m", "2026-11-07", "15:00", "2026-11-07T14:45"],
    ["1d", "2026-11-07", "00:30", "2026-11-06T00:30"],
    ["day9", "2026-11-07", "", "2026-11-07T09:00"],
    ["prev9", "2026-11-01", "", "2026-10-31T09:00"],
  ])("%s su %s %s → %s", (preset, date, time, expected) => {
    expect(reminderFromPreset(preset, date, time)).toBe(expected);
  });

  it("senza data non c'è un promemoria relativo", () => {
    expect(reminderFromPreset("15m", "", "")).toBeNull();
  });
});
