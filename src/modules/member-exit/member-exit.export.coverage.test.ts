import { describe, expect, it } from "vitest";
import { archivePartFor } from "./member-exit.export";
import { MEMBER_EXIT_RULES } from "./member-exit.rules";

describe("l'archivio copre ogni voce export_erase del registro", () => {
  const keys = Object.entries(MEMBER_EXIT_RULES)
    .filter(([, rule]) => rule.action === "export_erase")
    .map(([key]) => key);

  it("ogni chiave export_erase ha una parte nell'archivio o un'esclusione con motivo", () => {
    const senzaParte = keys.filter((k) => archivePartFor(k) === null);
    expect(senzaParte, `voci export_erase senza parte nell'archivio: ${senzaParte.join(", ")}`).toEqual([]);
  });

  it("le parti indicano un percorso e le esclusioni un motivo", () => {
    for (const k of keys) {
      const r = archivePartFor(k)!;
      if ("part" in r) expect(r.part).toMatch(/^[a-z-]+[/.]/);
      else expect(r.excluded.length).toBeGreaterThan(10);
    }
  });

  it("una voce nuova senza mappa fa fallire il legame", () => {
    expect(archivePartFor("Tabella/Nuova")).toBeNull();
  });
});
