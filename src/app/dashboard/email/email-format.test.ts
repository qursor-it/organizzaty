import { describe, expect, it } from "vitest";
import {
  contactInitials,
  dayGroupLabel,
  forwardSubject,
  fullDateLabel,
  listTimeLabel,
  quotedBody,
  replySubject,
  syncTimeLabel,
} from "./email-format";

// Mezzanotte e mezza a Roma (22:30 UTC del giorno prima): i confini del
// giorno vanno letti nel fuso Rome, non in UTC.
const now = new Date("2026-09-23T22:30:00Z");

describe("date della casella", () => {
  it.each([
    ["stesso giorno a Roma", "2026-09-23T22:10:00Z", "Oggi", "00:10"],
    ["ieri a Roma, stesso giorno in UTC", "2026-09-23T20:00:00Z", "Ieri", "Ieri"],
    ["stesso anno", "2026-09-21T08:00:00Z", "Lunedì 21 settembre", "21 set"],
    ["anno precedente", "2025-12-30T08:00:00Z", "Martedì 30 dicembre 2025", "30 dic 25"],
  ])("%s", (_label, iso, group, time) => {
    const date = new Date(iso);
    expect(dayGroupLabel(date, now)).toBe(group);
    expect(listTimeLabel(date, now)).toBe(time);
  });

  it("orario di sincronizzazione", () => {
    expect(syncTimeLabel(new Date("2026-09-23T20:00:00Z"), now)).toBe("Ieri, 22:00");
    expect(syncTimeLabel(new Date("2026-09-21T08:00:00Z"), now)).toBe("21 set, 10:00");
  });

  it("data completa con il giorno maiuscolo", () => {
    expect(fullDateLabel(new Date("2026-09-24T08:32:00Z"))).toBe("Gio 24 settembre 2026, 10:32");
  });
});

describe("oggetto di risposta e inoltro", () => {
  it.each([
    ["Preventivo", "Re: Preventivo"],
    ["RE: Re: Preventivo", "Re: Preventivo"],
    ["R: Preventivo", "Re: Preventivo"],
    [null, "Re: (nessun oggetto)"],
  ])("replySubject(%s)", (subject, expected) => {
    expect(replySubject(subject)).toBe(expected);
  });

  it("inoltro senza raddoppiare il prefisso", () => {
    expect(forwardSubject("Fwd: Foto")).toBe("Fwd: Foto");
  });
});

describe("quotedBody", () => {
  it("cita il testo semplice escapato, un paragrafo per blocco", () => {
    const html = quotedBody(
      { body: "Ciao <Marco>\nriga due\n\nSaluti", from: "anna@x.it", date: new Date("2026-09-24T08:32:00Z") },
      "reply",
    );
    expect(html).toBe(
      "<p></p><p></p><p>Il Gio 24 settembre 2026, 10:32, anna@x.it ha scritto:</p>" +
        "<blockquote><p>Ciao &lt;Marco&gt;<br>riga due</p><p>Saluti</p></blockquote>",
    );
  });
});

describe("contactInitials", () => {
  it.each([
    ["Giulia Ferrari", "GF"],
    ["g.ferrari@ferrari.it", "GF"],
    ["amministrazione@dolcevita.it", "A"],
  ])("%s → %s", (input, expected) => {
    expect(contactInitials(input)).toBe(expected);
  });
});
