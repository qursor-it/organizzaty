import { describe, expect, it } from "vitest";
import { SECRET_COLUMNS } from "@/modules/exports/export.rewrite";
import { IMPORT_SECRET_ACTIONS, undecidedImportSecrets } from "./import.secrets";
import { importTimeoutMs } from "./import.verify";

const MIN = 60_000;

describe("importTimeoutMs", () => {
  it("minimo di 5 minuti, massimo di 60, proporzionale in mezzo", () => {
    expect(importTimeoutMs(0)).toBe(5 * MIN);
    expect(importTimeoutMs(200_000)).toBe(5 * MIN);
    expect(importTimeoutMs(1_000_000)).toBe(1_500_000);
    expect(importTimeoutMs(2_400_000)).toBe(60 * MIN);
    expect(importTimeoutMs(50_000_000)).toBe(60 * MIN);
  });
  it("e' monotono", () => {
    let prev = 0;
    for (const n of [0, 1, 1e5, 1e6, 2e6, 3e6, 1e8]) {
      const t = importTimeoutMs(n);
      expect(t).toBeGreaterThanOrEqual(prev);
      prev = t;
    }
  });
});

describe("IMPORT_SECRET_ACTIONS", () => {
  it("ogni segreto di una tabella importata ha una decisione con il motivo", () => {
    expect(undecidedImportSecrets()).toEqual([]);
    for (const [key, a] of Object.entries(IMPORT_SECRET_ACTIONS)) {
      expect(a.reason.length, key).toBeGreaterThan(10);
      expect(SECRET_COLUMNS.some((s) => `${s.table}.${s.column}` === key), `${key} non e' in SECRET_COLUMNS`).toBe(true);
    }
  });
  it("le decisioni chiave", () => {
    expect(IMPORT_SECRET_ACTIONS["FileShare.passwordHash"].kind).toBe("keep");
    expect(IMPORT_SECRET_ACTIONS["EmailAccount.encryptedPassword"].kind).toBe("blank");
  });
});
