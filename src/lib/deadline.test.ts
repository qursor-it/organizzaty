import { describe, expect, it } from "vitest";
import { deadlineChip, type Deadline } from "./deadline";

// La regola `deadlineOf` (giorni di calendario a Roma, stati chiusi) è coperta
// da project-metrics.test.ts tramite `projectDeadline`; qui solo la pastiglia.
const copy = {
  overdue: (d: number) => `scaduta da ${d}`,
  today: "oggi",
  upcoming: (d: number) => `tra ${d}`,
};

describe("deadlineChip", () => {
  it.each<[Deadline, ReturnType<typeof deadlineChip>]>([
    [{ kind: "none" }, null],
    [{ kind: "closed" }, null],
    [{ kind: "overdue", days: 3 }, { tone: "danger", label: "scaduta da 3" }],
    [{ kind: "today" }, { tone: "warning", label: "oggi" }],
    [{ kind: "upcoming", days: 5, soon: true }, { tone: "warning", label: "tra 5" }],
    [{ kind: "upcoming", days: 20, soon: false }, { tone: "neutral", label: "tra 20" }],
  ])("%o → %o", (deadline, atteso) => {
    expect(deadlineChip(deadline, copy)).toEqual(atteso);
  });
});
