import { describe, it, expect } from "vitest";
import { addDaysToKey, dayKeyInTz, mondayKeyOf, wallTimeToUtc } from "./datetime";

describe("mondayKeyOf", () => {
  it("un lunedì è il lunedì di sé stesso", () => {
    expect(mondayKeyOf("2026-07-13")).toBe("2026-07-13");
  });

  it("un giorno in mezzo alla settimana torna al lunedì", () => {
    expect(mondayKeyOf("2026-07-15")).toBe("2026-07-13"); // mercoledì
  });

  it("la domenica appartiene alla settimana del lunedì precedente", () => {
    expect(mondayKeyOf("2026-07-19")).toBe("2026-07-13");
  });

  it("cavallo d'anno: capodanno può stare nella settimana dell'anno prima", () => {
    expect(mondayKeyOf("2026-01-01")).toBe("2025-12-29"); // giovedì
  });
});

describe("addDaysToKey", () => {
  it("somma una settimana attraversando il cambio mese", () => {
    expect(addDaysToKey("2026-07-27", 7)).toBe("2026-08-03");
  });

  it("giorni negativi tornano alla settimana precedente", () => {
    expect(addDaysToKey("2026-07-13", -7)).toBe("2026-07-06");
  });

  it("zero giorni è identità", () => {
    expect(addDaysToKey("2026-07-13", 0)).toBe("2026-07-13");
  });

  it("attraversa il cambio ora legale senza saltare giorni", () => {
    // Ultima domenica di ottobre 2026 (fine CEST): l'aritmetica sulle chiavi
    // non deve risentire dell'ora in più.
    expect(addDaysToKey("2026-10-24", 1)).toBe("2026-10-25");
    expect(addDaysToKey("2026-10-25", 1)).toBe("2026-10-26");
  });
});

describe("coerenza chiavi ↔ istanti (Europe/Rome)", () => {
  it("la mezzanotte Rome di una chiave ricade nella stessa chiave", () => {
    const key = "2026-07-15";
    expect(dayKeyInTz(wallTimeToUtc(`${key}T00:00`))).toBe(key);
  });

  it("un dueDate salvato a mezzanotte UTC ricade nello stesso giorno a Roma", () => {
    // Convenzione degli <input type="date">: "YYYY-MM-DD" → mezzanotte UTC.
    expect(dayKeyInTz(new Date("2026-07-15T00:00:00.000Z"))).toBe("2026-07-15");
    // Anche in inverno (UTC+1).
    expect(dayKeyInTz(new Date("2026-12-15T00:00:00.000Z"))).toBe("2026-12-15");
  });
});
