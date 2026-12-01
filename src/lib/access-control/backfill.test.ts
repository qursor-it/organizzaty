import { describe, it, expect } from "vitest";
import { computeMissingModuleAccessRows } from "./backfill";
import { DEFAULT_MODULE_ACCESS } from "./defaults";
import { MODULE_KEYS } from "./modules";

describe("computeMissingModuleAccessRows", () => {
  it("crea una riga per ogni modulo per una membership senza righe esistenti", () => {
    const rows = computeMissingModuleAccessRows(
      [{ id: "m1", role: "member" }],
      [],
    );
    expect(rows).toHaveLength(MODULE_KEYS.length);
    expect(rows.every((r) => r.membershipId === "m1")).toBe(true);
    const moneyRow = rows.find((r) => r.module === "money");
    expect(moneyRow?.level).toBe(DEFAULT_MODULE_ACCESS.money.member); // "none"
  });

  it("usa i default corretti per admin", () => {
    const rows = computeMissingModuleAccessRows(
      [{ id: "m1", role: "admin" }],
      [],
    );
    const moneyRow = rows.find((r) => r.module === "money");
    expect(moneyRow?.level).toBe(DEFAULT_MODULE_ACCESS.money.admin); // "manage"
  });

  // Una riga esistente non viene mai ricreata né sovrascritta, a prescindere
  // dal fatto che il suo livello combaci col default "atteso" per il ruolo:
  // il backfill non tocca mai grant già personalizzati.
  it("non ricrea una riga già esistente (money e clients, default diversi)", () => {
    for (const existingModule of ["money", "clients"] as const) {
      const rows = computeMissingModuleAccessRows(
        [{ id: "m1", role: "member" }],
        [{ membershipId: "m1", module: existingModule }],
      );
      expect(rows, existingModule).toHaveLength(MODULE_KEYS.length - 1);
      expect(rows.some((r) => r.module === existingModule), existingModule).toBe(false);
    }
  });

  it("processa più membership indipendentemente", () => {
    const rows = computeMissingModuleAccessRows(
      [
        { id: "m1", role: "admin" },
        { id: "m2", role: "member" },
      ],
      [],
    );
    expect(rows.filter((r) => r.membershipId === "m1")).toHaveLength(MODULE_KEYS.length);
    expect(rows.filter((r) => r.membershipId === "m2")).toHaveLength(MODULE_KEYS.length);
  });

  it("nessuna riga da creare: senza membership o con tutte le righe già esistenti", () => {
    expect(computeMissingModuleAccessRows([], [])).toEqual([]);
    expect(
      computeMissingModuleAccessRows(
        [{ id: "m1", role: "member" }],
        MODULE_KEYS.map((module) => ({ membershipId: "m1", module })),
      ),
    ).toEqual([]);
  });
});
