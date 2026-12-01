import { describe, it, expect } from "vitest";
import { wallTimeToUtc } from "./datetime";
import { buildGoogleCalendarUrl, selectGuestEmails } from "./google-calendar-link";

function paramsOf(url: string): URLSearchParams {
  return new URL(url).searchParams;
}

describe("buildGoogleCalendarUrl", () => {
  it("evento con orario: dates è l'istante UTC esatto", () => {
    const url = buildGoogleCalendarUrl({
      title: "Call cliente",
      startAt: new Date("2026-07-10T09:00:00Z"),
      endAt: new Date("2026-07-10T10:00:00Z"),
      allDay: false,
    });

    expect(paramsOf(url).get("dates")).toBe("20260710T090000Z/20260710T100000Z");
  });

  it("all-day di un solo giorno: end è il giorno dopo (esclusivo)", () => {
    const url = buildGoogleCalendarUrl({
      title: "Ferie",
      startAt: wallTimeToUtc("2026-07-10T00:00"),
      endAt: wallTimeToUtc("2026-07-10T23:59"),
      allDay: true,
    });

    expect(paramsOf(url).get("dates")).toBe("20260710/20260711");
  });

  it("all-day multi-giorno: end è (ultimo giorno + 1), non (primo giorno + 1)", () => {
    const url = buildGoogleCalendarUrl({
      title: "Trasferta",
      startAt: wallTimeToUtc("2026-07-10T00:00"),
      endAt: wallTimeToUtc("2026-07-12T23:59"),
      allDay: true,
    });

    expect(paramsOf(url).get("dates")).toBe("20260710/20260713");
  });

  it("all-day in CEST (estate, Rome = UTC+2): nessuno slittamento di un giorno", () => {
    // wallTimeToUtc("2026-07-10T00:00") → 2026-07-09T22:00:00Z: usare
    // getUTCDate() qui darebbe "20260709", sbagliato.
    const url = buildGoogleCalendarUrl({
      title: "Evento estivo",
      startAt: wallTimeToUtc("2026-07-10T00:00"),
      endAt: wallTimeToUtc("2026-07-10T23:59"),
      allDay: true,
    });

    expect(paramsOf(url).get("dates")).toBe("20260710/20260711");
  });

  it("all-day in CET (inverno, Rome = UTC+1): nessuno slittamento di un giorno", () => {
    const url = buildGoogleCalendarUrl({
      title: "Evento invernale",
      startAt: wallTimeToUtc("2026-01-10T00:00"),
      endAt: wallTimeToUtc("2026-01-10T23:59"),
      allDay: true,
    });

    expect(paramsOf(url).get("dates")).toBe("20260110/20260111");
  });

  it("con detailsUrl (modifica): details = description + link HUB", () => {
    const url = buildGoogleCalendarUrl({
      title: "Evento",
      description: "Nota",
      detailsUrl: "http://localhost:3000/dashboard/calendario?event=abc",
      startAt: new Date("2026-07-10T09:00:00Z"),
      endAt: new Date("2026-07-10T10:00:00Z"),
      allDay: false,
    });

    expect(paramsOf(url).get("details")).toBe(
      "Nota\n\nVedi su HUB: http://localhost:3000/dashboard/calendario?event=abc",
    );
  });

  it("solo detailsUrl, senza description: nessuna riga vuota iniziale", () => {
    const url = buildGoogleCalendarUrl({
      title: "Evento",
      description: null,
      detailsUrl: "http://localhost:3000/dashboard/calendario?event=abc",
      startAt: new Date("2026-07-10T09:00:00Z"),
      endAt: new Date("2026-07-10T10:00:00Z"),
      allDay: false,
    });

    expect(paramsOf(url).get("details")).toBe(
      "Vedi su HUB: http://localhost:3000/dashboard/calendario?event=abc",
    );
  });

  it("produce sempre un URL valido", () => {
    const url = buildGoogleCalendarUrl({
      title: "Evento",
      startAt: new Date("2026-07-10T09:00:00Z"),
      endAt: new Date("2026-07-10T10:00:00Z"),
      allDay: false,
    });

    expect(() => new URL(url)).not.toThrow();
  });

  it("con guestEmails valorizzato, add è la lista comma-separated", () => {
    const url = buildGoogleCalendarUrl({
      title: "Evento",
      startAt: new Date("2026-07-10T09:00:00Z"),
      endAt: new Date("2026-07-10T10:00:00Z"),
      allDay: false,
      guestEmails: ["mario@example.com", "giulia@example.com"],
    });

    expect(paramsOf(url).get("add")).toBe("mario@example.com,giulia@example.com");
  });
});

describe("selectGuestEmails", () => {
  const users = [
    { id: "1", googleCalendarEmail: "alice@example.com" },
    { id: "2", googleCalendarEmail: null },
    { id: "3", googleCalendarEmail: "carol@example.com" },
  ];

  it("include solo i partecipanti selezionati che hanno un'email impostata", () => {
    const result = selectGuestEmails(users, new Set(["1", "2"]));
    expect(result).toEqual(["alice@example.com"]);
  });

  it("include più partecipanti con email, in ordine", () => {
    const result = selectGuestEmails(users, new Set(["1", "2", "3"]));
    expect(result).toEqual(["alice@example.com", "carol@example.com"]);
  });

  it("nessun partecipante selezionato → array vuoto", () => {
    const result = selectGuestEmails(users, new Set());
    expect(result).toEqual([]);
  });

  it("partecipante selezionato senza email → escluso, nessun errore", () => {
    const result = selectGuestEmails(users, new Set(["2"]));
    expect(result).toEqual([]);
  });
});
