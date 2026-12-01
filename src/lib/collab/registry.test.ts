import { describe, expect, it } from "vitest";
import { COLLAB_FIELD_REGISTRY, parseDocName } from "./registry";

const CUID = "cabc0defg1hij2klm3nop4";

describe("parseDocName", () => {
  it("accetta note:<cuid> (entità a campo singolo)", () => {
    const parsed = parseDocName(`note:${CUID}`);
    expect(parsed).not.toBeNull();
    expect(parsed?.entityKey).toBe("note");
    expect(parsed?.id).toBe(CUID);
    expect(parsed?.field.column).toBe("content");
    expect(parsed?.field.module).toBe("notes");
  });

  it("accetta quote:<cuid>:terms (campo esplicito)", () => {
    const parsed = parseDocName(`quote:${CUID}:terms`);
    expect(parsed).not.toBeNull();
    expect(parsed?.entityKey).toBe("quote");
    expect(parsed?.field.column).toBe("terms");
    expect(parsed?.field.module).toBe("quotes");
  });

  it("accetta quote:<cuid>:notes (altro campo della stessa entità)", () => {
    const parsed = parseDocName(`quote:${CUID}:notes`);
    expect(parsed).not.toBeNull();
    expect(parsed?.field.column).toBe("notes");
  });

  it("rifiuta ogni forma malformata o sconosciuta", () => {
    const casi = [
      ["entità sconosciuta", `ufo:${CUID}`],
      ["id malformato (non cuid)", "note:not-a-cuid!"],
      ["id malformato (troppo corto)", "note:short"],
      ["campo sconosciuto per un'entità nota", `quote:${CUID}:bogus`],
      // "task" ha solo "description" nel registro, ma richiede comunque il
      // segmento esplicito (solo "note" usa la forma a due segmenti).
      ["entità multi-campo senza il segmento campo", `task:${CUID}`],
      ["segmenti in eccesso", `quote:${CUID}:terms:extra`],
      ["stringa vuota", ""],
      ["solo i due punti", ":"],
      ["entità senza id", "note:"],
      ["id senza entità", `:${CUID}`],
    ] as const;
    for (const [label, name] of casi) {
      expect(parseDocName(name), label).toBeNull();
    }
  });
});

/**
 * Fase 4 — mention nei campi collaborativi: ogni entry `richtext` deve poter
 * comporre titolo (labelColumn) e deep-link (mentionPath) di una notifica
 * mention (vedi services/collab/hooks.ts storeDocument). Il canvas non ha
 * mention (niente estensione Mention nel suo schema — kind "canvas", non
 * TipTap) e per costruzione NON deve avere questi campi.
 */
describe("COLLAB_FIELD_REGISTRY — labelColumn/mentionPath (Fase 4)", () => {
  const canvasFields = COLLAB_FIELD_REGISTRY.filter((f) => f.kind === "canvas");

  it("il canvas non ha labelColumn/mentionPath", () => {
    expect(canvasFields.length).toBeGreaterThan(0);
    for (const field of canvasFields) {
      expect(field.labelColumn).toBeUndefined();
      expect(field.mentionPath).toBeUndefined();
    }
  });

  function pathFor(entity: string, field: string | undefined, id: string, row: Record<string, unknown>) {
    const entry = COLLAB_FIELD_REGISTRY.find((f) => f.entity === entity && f.field === field);
    if (!entry?.mentionPath) throw new Error(`entry non trovata: ${entity}:${field}`);
    return entry.mentionPath(id, row);
  }

  it("note → /dashboard/note/<id>", () => {
    expect(pathFor("note", undefined, CUID, {})).toBe(`/dashboard/note/${CUID}`);
  });

  it("task → /dashboard/task/<code> quando il task ha un codice", () => {
    expect(pathFor("task", "description", CUID, { code: "HUB-12" })).toBe("/dashboard/task/HUB-12");
  });

  it("task → /dashboard/task/<id> quando il task non ha codice (workspace senza prefisso)", () => {
    expect(pathFor("task", "description", CUID, { code: null })).toBe(`/dashboard/task/${CUID}`);
  });

  it("quote notes/terms → /dashboard/preventivi/<id>, stesso path per entrambi i campi", () => {
    expect(pathFor("quote", "notes", CUID, {})).toBe(`/dashboard/preventivi/${CUID}`);
    expect(pathFor("quote", "terms", CUID, {})).toBe(`/dashboard/preventivi/${CUID}`);
  });

  it("communication → pagina cliente quando clientId è valorizzato", () => {
    expect(pathFor("communication", "body", CUID, { clientId: "cli1", leadId: null })).toBe(
      "/dashboard/clienti/cli1",
    );
  });

  it("communication → pagina lead quando clientId è null (comunicazione su un lead)", () => {
    expect(pathFor("communication", "body", CUID, { clientId: null, leadId: "lead1" })).toBe(
      "/dashboard/lead/lead1",
    );
  });

  it("labelColumn: quote/invoice usano 'number' (non 'title', assente su Invoice e opzionale su Quote)", () => {
    const quoteNotes = COLLAB_FIELD_REGISTRY.find((f) => f.entity === "quote" && f.field === "notes");
    const quoteTerms = COLLAB_FIELD_REGISTRY.find((f) => f.entity === "quote" && f.field === "terms");
    const invoice = COLLAB_FIELD_REGISTRY.find((f) => f.entity === "invoice" && f.field === "notes");
    expect(quoteNotes?.labelColumn).toBe("number");
    expect(quoteTerms?.labelColumn).toBe("number");
    expect(invoice?.labelColumn).toBe("number");
  });
});
