import { describe, it, expect } from "vitest";
import { buildGreeting } from "./greeting";

const first = () => 0;
const base = { name: "Gianmarco Ferruzzi", overdue: 0, today: 0 };

describe("buildGreeting", () => {
  // Confini in ora di Roma, sia con l'ora solare (+1) sia con la legale (+2).
  it.each([
    ["2026-01-15T03:59:00Z", "Ancora al lavoro"],
    ["2026-01-15T11:59:00Z", "Buongiorno"],
    ["2026-07-01T11:00:00Z", "Buon pomeriggio"],
    ["2026-01-15T17:00:00Z", "Buonasera"],
  ])("alle %s saluta con «%s» e il primo nome", (iso, saluto) => {
    expect(buildGreeting({ ...base, now: new Date(iso) }, first).title).toBe(`${saluto}, Gianmarco`);
  });

  it("i task in ritardo hanno la precedenza su quelli di oggi", () => {
    const g = buildGreeting({ ...base, now: new Date("2026-10-01T08:00:00Z"), overdue: 3, today: 2 }, first);
    expect(g.message).toContain("3 task in ritardo");
  });

  it("senza ritardi parla dei task di oggi, al singolare se è uno", () => {
    const g = buildGreeting({ ...base, now: new Date("2026-10-01T08:00:00Z"), today: 1 }, first);
    expect(g.message).toBe("Oggi ti aspetta 1 task.");
  });

  it("senza scadenze usa il contesto del giorno (Natale)", () => {
    const g = buildGreeting({ ...base, now: new Date("2026-12-25T09:00:00Z") }, first);
    expect(g.message).toContain("Natale");
  });

  it("la data è il giorno di Roma, non quello UTC", () => {
    // 23:30 UTC del 30 settembre = 01:30 del 1° ottobre a Roma.
    const g = buildGreeting({ ...base, now: new Date("2026-09-30T23:30:00Z") }, first);
    expect(g.date).toBe("giovedì 1 ottobre");
  });
});
