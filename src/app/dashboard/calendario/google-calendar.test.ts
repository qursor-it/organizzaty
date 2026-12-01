import { describe, expect, it } from "vitest";
import { googleCalendarUrl } from "./google-calendar";

function paramsOf(url: string): URLSearchParams {
  return new URL(url).searchParams;
}

describe("googleCalendarUrl", () => {
  it.each([
    {
      label: "evento con orario",
      input: {
        title: "Review sito",
        description: null,
        startAt: new Date("2026-09-04T08:00:00Z"),
        endAt: new Date("2026-09-04T09:00:00Z"),
        allDay: false,
      },
      expectedDates: "20260904T080000Z/20260904T090000Z",
    },
    {
      label: "evento tutto il giorno",
      input: {
        title: "Ferie",
        description: null,
        // 2026-09-04 00:00 / 23:59 ora di Roma (CEST, UTC+2).
        startAt: new Date("2026-09-03T22:00:00Z"),
        endAt: new Date("2026-09-04T21:59:00Z"),
        allDay: true,
      },
      expectedDates: "20260904/20260905",
    },
  ])("$label: dates coerenti con allDay", ({ input, expectedDates }) => {
    const url = googleCalendarUrl(input);
    expect(paramsOf(url).get("dates")).toBe(expectedDates);
  });

  it("guests e description finiscono nei parametri add/details, detailsUrl in coda", () => {
    const url = googleCalendarUrl({
      title: "Call cliente",
      description: "Nota riservata",
      startAt: new Date("2026-09-04T08:00:00Z"),
      endAt: new Date("2026-09-04T09:00:00Z"),
      allDay: false,
      guests: ["mario@example.com", "giulia@example.com"],
      detailsUrl: "http://localhost:3000/dashboard/calendario?event=abc",
    });
    const params = paramsOf(url);

    expect(params.get("add")).toBe("mario@example.com,giulia@example.com");
    expect(params.get("details")).toBe(
      "Nota riservata\n\nVedi su HUB: http://localhost:3000/dashboard/calendario?event=abc",
    );
  });
});
