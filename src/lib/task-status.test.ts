import { describe, it, expect } from "vitest";
import { TaskStatus } from "@/generated/prisma/client";
import { CLOSED_TASK_STATUSES, isTaskClosed, isTaskOverdue } from "./task-status";

describe("isTaskClosed", () => {
  it("considera chiusi fatto, annullato e cestino", () => {
    expect(isTaskClosed("done")).toBe(true);
    expect(isTaskClosed("cancelled")).toBe(true);
    expect(isTaskClosed("archived")).toBe(true);
  });

  it("lascia aperto tutto il lavoro ancora in corso", () => {
    expect(isTaskClosed("todo")).toBe(false);
    expect(isTaskClosed("in_progress")).toBe(false);
    expect(isTaskClosed("blocked")).toBe(false);
    expect(isTaskClosed("review")).toBe(false);
  });

  it("non chiude un task per uno stato che non esiste", () => {
    expect(isTaskClosed("")).toBe(false);
    expect(isTaskClosed("inventato")).toBe(false);
  });

  it("classifica ogni stato dell'enum: un nuovo stato va deciso, non ignorato", () => {
    const tutti = Object.values(TaskStatus);
    const chiusi = tutti.filter(isTaskClosed);
    // Se domani nascesse uno stato terminale nuovo (es. "rejected"), questo
    // conteggio cambierebbe solo dopo averlo aggiunto a CLOSED_TASK_STATUSES —
    // che è esattamente la decisione da non dimenticare: le query dei task
    // aperti e la pastiglia "in ritardo" leggono da lì.
    expect(chiusi).toEqual([...CLOSED_TASK_STATUSES]);
    expect(tutti.length - chiusi.length).toBe(4);
  });
});

describe("isTaskOverdue", () => {
  // Metà pomeriggio a Roma (13:00 UTC = 15:00 CEST): il giorno è lo stesso
  // comunque si guardi l'istante, così il test non dipende dall'ora in cui gira.
  const ora = new Date("2026-08-19T13:00:00.000Z");

  it("è in ritardo un task aperto scaduto ieri", () => {
    expect(isTaskOverdue({ status: "todo", dueDate: "2026-08-18T09:00:00.000Z" }, ora)).toBe(true);
  });

  it("non è in ritardo un task chiuso, per quanto vecchia sia la scadenza", () => {
    for (const status of CLOSED_TASK_STATUSES) {
      expect(isTaskOverdue({ status, dueDate: "2025-01-01T09:00:00.000Z" }, ora)).toBe(false);
    }
  });

  it("la giornata di scadenza non è ancora un ritardo", () => {
    expect(isTaskOverdue({ status: "todo", dueDate: "2026-08-19T06:00:00.000Z" }, ora)).toBe(false);
    expect(isTaskOverdue({ status: "todo", dueDate: "2026-08-19T21:59:00.000Z" }, ora)).toBe(false);
  });

  it("una scadenza futura non è un ritardo", () => {
    expect(isTaskOverdue({ status: "in_progress", dueDate: "2026-08-20T06:00:00.000Z" }, ora)).toBe(
      false,
    );
  });

  it("senza scadenza non c'è ritardo", () => {
    expect(isTaskOverdue({ status: "todo", dueDate: null }, ora)).toBe(false);
  });

  it("il confine è la mezzanotte di Roma, non quella UTC", () => {
    // 22:30 UTC del 18 agosto = 00:30 del 19 a Roma: la giornata in corso è il
    // 19. Le due scadenze qui sotto cadono entrambe il 18 in UTC ma in due
    // giorni diversi a Roma, ed è la lettura romana quella giusta — prendere
    // la mezzanotte locale del processo (UTC sul server, Rome nel browser)
    // faceva colorare la pastiglia in modo diverso nei due render.
    const notte = new Date("2026-08-18T22:30:00.000Z");
    const scadutaIeri = { status: "todo", dueDate: "2026-08-18T20:00:00.000Z" };
    const inGiornata = { status: "todo", dueDate: "2026-08-18T23:00:00.000Z" };

    expect(isTaskOverdue(scadutaIeri, notte)).toBe(true);
    expect(isTaskOverdue(inGiornata, notte)).toBe(false);
  });

  it("accetta la scadenza anche come Date, non solo come stringa ISO", () => {
    expect(isTaskOverdue({ status: "todo", dueDate: new Date("2026-08-01") }, ora)).toBe(true);
  });
});
