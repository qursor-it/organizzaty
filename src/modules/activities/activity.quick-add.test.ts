import { describe, expect, it } from "vitest";
import { parseQuickAdd } from "./activity.quick-add";

// Venerdì 6 novembre 2026.
const TODAY = "2026-11-06";

describe("parseQuickAdd", () => {
  it.each([
    ["Chiama Rossi oggi", "2026-11-06"],
    ["Chiama Rossi domani", "2026-11-07"],
    ["Chiama Rossi dopodomani", "2026-11-08"],
    ["Chiama Rossi tra 3 giorni", "2026-11-09"],
    ["Chiama Rossi fra una settimana", "2026-11-13"],
    ["Chiama Rossi lunedì", "2026-11-09"],
    ["Chiama Rossi lunedi", "2026-11-09"],
    // Lo stesso giorno della settimana è il prossimo, non oggi.
    ["Chiama Rossi venerdì", "2026-11-13"],
    ["Chiama Rossi il 12/11", "2026-11-12"],
    ["Chiama Rossi 3/1", "2027-01-03"],
    ["Chiama Rossi 12/11/2027", "2027-11-12"],
    ["Chiama Rossi 12 nov", "2026-11-12"],
    ["Chiama Rossi il 2 marzo", "2027-03-02"],
    ["Chiama Rossi 5 settembre 2027", "2027-09-05"],
  ])("%s → %s", (text, dueDate) => {
    const r = parseQuickAdd(text, TODAY);
    expect(r).toMatchObject({ title: "Chiama Rossi", dueDate, time: null });
  });

  it.each([
    ["Call domani alle 15", "2026-11-07", "15:00"],
    ["Call domani alle 9.30", "2026-11-07", "09:30"],
    ["Call 15:30", TODAY, "15:30"],
    ["Call ore 8", TODAY, "08:00"],
  ])("orario: %s", (text, dueDate, time) => {
    expect(parseQuickAdd(text, TODAY)).toMatchObject({ title: "Call", dueDate, time });
  });

  it("estrae priorità e codice task, tenendo il codice nel titolo", () => {
    const r = parseQuickAdd("Chiama Rossi per HUB-12 domani alle 15 p1", TODAY);
    expect(r).toEqual({
      title: "Chiama Rossi per HUB-12",
      dueDate: "2026-11-07",
      time: "15:00",
      priority: "urgent",
      taskCode: "HUB-12",
      recurrence: null,
      matches: [
        { kind: "task", start: 17, end: 23 },
        { kind: "date", start: 24, end: 30 },
        { kind: "time", start: 31, end: 38 },
        { kind: "priority", start: 39, end: 41 },
      ],
    });
  });

  it.each([
    "Comprare 3 oggetti",
    "Rivedere il capitolo 12",
    "Aggiornare gli step2",
    "Data non valida 31/02",
    "Preparare la demo",
    "domanio",
  ])("non inventa nulla: %s", (text) => {
    const r = parseQuickAdd(text, TODAY);
    expect(r).toMatchObject({ title: text, dueDate: null, time: null, priority: null, taskCode: null, recurrence: null });
  });

  it.each([
    ["Backup ogni giorno", "day:1", TODAY],
    ["Backup ogni 3 giorni", "day:3", TODAY],
    ["Backup ogni settimana", "week:1", TODAY],
    ["Backup ogni 2 settimane", "week:2", TODAY],
    ["Backup ogni mese", "month:1", TODAY],
    ["Backup ogni anno", "year:1", TODAY],
    // "ogni lunedì": la serie parte dal prossimo lunedì, non legge "lunedì" due volte.
    ["Backup ogni lunedì", "week:1", "2026-11-09"],
    // Detto di venerdì, "ogni venerdì" parte da oggi.
    ["Backup ogni venerdì", "week:1", TODAY],
    ["Backup nei giorni feriali", "weekdays", TODAY],
    ["Backup ogni giorno feriale", "weekdays", TODAY],
  ])("ricorrenza: %s", (text, recurrence, dueDate) => {
    expect(parseQuickAdd(text, TODAY)).toMatchObject({ title: "Backup", recurrence, dueDate });
  });

  it("ricorrenza con una data di partenza esplicita e un orario", () => {
    expect(parseQuickAdd("Report ogni mese dal 1/12 alle 9", TODAY)).toMatchObject({
      title: "Report dal",
      recurrence: "month:1",
      dueDate: "2026-12-01",
      time: "09:00",
    });
  });
});
