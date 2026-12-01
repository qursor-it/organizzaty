import { describe, expect, it } from "vitest";
import { disabledGroupKeys, isToggleableModule, modulesOfGroups, TOGGLEABLE_MODULE_GROUPS } from "./modules";

describe("moduli aggiuntivi", () => {
  it("solo i moduli aggiuntivi si spengono, e ciascuno in un solo gruppo", () => {
    // Snapshot scritto a mano: un modulo che entra o esce dagli aggiuntivi è una decisione di prodotto.
    const spegnibili = TOGGLEABLE_MODULE_GROUPS.flatMap((g) => [...g.modules]) as string[];
    expect([...spegnibili].sort()).toEqual([
      "call_proposals",
      "candidates",
      "communications",
      "email_accounts",
      "file_shares",
      "leads",
      "personal_finance",
    ]);
    expect(new Set(spegnibili).size).toBe(spegnibili.length);
    expect(isToggleableModule("leads")).toBe(true);
    expect(isToggleableModule("invoices")).toBe(false);
  });

  it("gruppi -> moduli -> gruppi torna al punto di partenza", () => {
    expect(modulesOfGroups(["communications", "leads"])).toEqual(["leads", "communications", "email_accounts"]);
    expect(disabledGroupKeys(modulesOfGroups(["communications", "leads"]))).toEqual(["leads", "communications"]);
  });
});
