import { describe, expect, it } from "vitest";
import { nextDueKey, recurrenceLabel } from "./activity.recurrence";

// Venerdì 6 novembre 2026.
const TODAY = "2026-11-06";

describe("nextDueKey", () => {
  it.each([
    ["ogni giorno, completata oggi → domani", "day:1", "2026-11-06", "2026-11-07"],
    ["ogni giorno, in ritardo di 3 giorni → domani, non un giorno passato", "day:1", "2026-11-03", "2026-11-07"],
    ["ogni 3 giorni resta allineata alla serie", "day:3", "2026-11-01", "2026-11-07"],
    ["ogni settimana, completata in anticipo → la settimana dopo la scadenza", "week:1", "2026-11-09", "2026-11-16"],
    ["ogni 2 settimane", "week:2", "2026-11-06", "2026-11-20"],
    ["ogni mese dal 31: il mese corto prende l'ultimo giorno", "month:1", "2026-01-31", "2026-11-30"],
    ["ogni mese", "month:1", "2026-11-06", "2026-12-06"],
    ["ogni anno dal 29 febbraio", "year:1", "2024-02-29", "2027-02-28"],
    ["giorni feriali di venerdì → lunedì", "weekdays", "2026-11-06", "2026-11-09"],
    ["giorni feriali, in ritardo da martedì → il primo feriale dopo oggi", "weekdays", "2026-11-03", "2026-11-09"],
  ])("%s", (_label, rule, dueKey, expected) => {
    expect(nextDueKey(rule, dueKey, TODAY)).toBe(expected);
  });

  it("rifiuta una regola sconosciuta", () => {
    expect(() => nextDueKey("ogni tanto", "2026-11-06", TODAY)).toThrow();
  });
});

describe("recurrenceLabel", () => {
  it.each([
    ["day:1", "Ogni giorno"],
    ["week:2", "Ogni 2 settimane"],
    ["weekdays", "Giorni feriali"],
  ])("%s → %s", (rule, label) => {
    expect(recurrenceLabel(rule)).toBe(label);
  });
});
