import { describe, it, expect } from "vitest";
import { collabAuditPayload } from "./audit-payload";
import { COLLAB_FIELD_REGISTRY, modelNameOf, type CollabField } from "./registry";

function campo(entity: string, field?: string): CollabField {
  const trovato = COLLAB_FIELD_REGISTRY.find(
    (f) => f.entity === entity && f.field === field,
  );
  if (!trovato) throw new Error(`registro senza ${entity}:${field}`);
  return trovato;
}

describe("collabAuditPayload", () => {
  it("misura il testo in caratteri e il canvas in elementi", () => {
    const testo = collabAuditPayload(campo("note"), { title: "Roadmap" }, { prima: 10, dopo: 42 });
    const disegno = collabAuditPayload(campo("canvas"), null, { prima: 3, dopo: 7 });

    expect(testo.before.content).toBe("10 caratteri");
    expect(testo.after.content).toBe("42 caratteri");
    expect(disegno.before.content).toBe("3 elementi");
    expect(disegno.after.content).toBe("7 elementi");
  });

  it("il titolo sta in entrambi gli snapshot: è contesto, non una modifica", () => {
    const p = collabAuditPayload(campo("note"), { title: "Roadmap" }, { prima: 10, dopo: 42 });
    expect(p.before.title).toBe("Roadmap");
    expect(p.after.title).toBe("Roadmap");
  });

  it("legge il titolo dalla colonna dichiarata nel registro, non da un nome fisso", () => {
    // Un preventivo si riconosce dal numero, un cliente dal nome.
    const preventivo = collabAuditPayload(
      campo("quote", "notes"),
      { number: "PRV-2026-001", name: "non è questo" },
      { prima: 1, dopo: 2 },
    );
    const cliente = collabAuditPayload(
      campo("client", "notes"),
      { name: "ACME Srl" },
      { prima: 1, dopo: 2 },
    );

    expect(preventivo.after.title).toBe("PRV-2026-001");
    expect(cliente.after.title).toBe("ACME Srl");
  });

  it("titolo assente, vuoto o non testuale viene omesso invece di finire come stringa strana", () => {
    for (const row of [null, {}, { title: "   " }, { title: 42 }]) {
      const p = collabAuditPayload(campo("note"), row, { prima: 1, dopo: 2 });
      expect(p.after).not.toHaveProperty("title");
    }
  });

});

describe("modelNameOf", () => {
  it("traduce l'accessor Prisma nel nome del modello usato dai service", () => {
    expect(modelNameOf(campo("client", "notes"))).toBe("Client");
    expect(modelNameOf(campo("quote", "terms"))).toBe("Quote");
    expect(modelNameOf(campo("communication", "body"))).toBe("Communication");
  });

  it("canvas e note condividono la tabella, quindi anche l'entità nell'audit", () => {
    expect(modelNameOf(campo("canvas"))).toBe("Note");
    expect(modelNameOf(campo("note"))).toBe("Note");
  });

  it("ogni entry del registro produce un nome in PascalCase", () => {
    for (const f of COLLAB_FIELD_REGISTRY) {
      expect(modelNameOf(f)).toMatch(/^[A-Z][A-Za-z]+$/);
    }
  });
});
