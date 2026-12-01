import { describe, expect, it } from "vitest";
import {
  buildPrivacyFilters,
  exclusionMessage,
  PERSONAL_COLUMNS,
  PRIVACY_FIXUPS,
  PRIVACY_RULES,
  summarizeExclusions,
  type PrivacyRule,
} from "./export.privacy";

/** Il registro e i predicati, senza database. Il confronto con lo schema e i dati veri sta in export.privacy.integration.test.ts. */
describe("PRIVACY_RULES", () => {
  it("ogni voce ha un motivo, una classe e una tabella una sola volta", () => {
    const seen = new Set<string>();
    for (const r of PRIVACY_RULES) {
      expect(r.why.trim().length, r.table).toBeGreaterThan(20);
      expect(["A", "B"]).toContain(r.class);
      expect(seen.has(r.table), `${r.table} duplicata`).toBe(false);
      seen.add(r.table);
    }
  });

  it("le classi sono quelle del piano: task e workspace sono B, il resto A", () => {
    const b = PRIVACY_RULES.filter((r) => r.class === "B").map((r) => r.table).sort();
    expect(b).toEqual(["KanbanColumn", "KanbanWorkspace", "Task"]);
    for (const t of ["Note", "NoteFolder", "FileFolder", "PersonalClient", "PersonalInvoice", "PersonalTaxPayment", "MoneyAccount"]) {
      expect(PRIVACY_RULES.find((r) => r.table === t)?.class, t).toBe("A");
    }
  });

  it("i figli dichiarati hanno un legame con il segnaposto del padre", () => {
    for (const r of PRIVACY_RULES) for (const c of r.children ?? []) expect(c.link, `${r.table} > ${c.table}`).toContain("{hidden}");
  });

  it("le colonne personali sono quelle della regola 4", () => {
    expect(PERSONAL_COLUMNS.Membership).toContain("taxCode");
    expect(PERSONAL_COLUMNS.Membership).toContain("companyTaxAccountId");
    expect(PERSONAL_COLUMNS.UserProfile).toEqual(["signatureUrl", "signatureStorageKey", "signatureMimeType", "discordUserId", "googleCalendarEmail"]);
  });

  it("niente em-dash ne' trattino medio nei predicati", () => {
    const all = JSON.stringify(buildPrivacyFilters("u1")) + PRIVACY_FIXUPS.join("");
    expect(all).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`));
  });
});

describe("buildPrivacyFilters", () => {
  const f = buildPrivacyFilters("utente1");

  it("Note: pubblica, dell'esportatore o condivisa con lui", () => {
    expect(f.Note).toContain(`"isPublic" OR "authorId" = 'utente1' OR 'utente1' = ANY("allowedViewerIds")`);
  });

  it("l'id dell'esportatore e' sempre escapato", () => {
    const evil = buildPrivacyFilters("x' OR '1'='1");
    expect(evil.Note).toContain(`'x'' OR ''1''=''1'`);
    expect(evil.Note).not.toContain(`= 'x' OR '1'`);
    for (const sql of Object.values(evil)) expect(sql.replaceAll("'x'' OR ''1''=''1'", "")).not.toContain("x'");
  });

  it("i figli seguono il padre: NoteTask per FK, i polimorfici per tipo", () => {
    expect(f.NoteTask).toContain(`"noteId" IN (SELECT "id" FROM "Note" WHERE NOT (`);
    expect(f.AuditLog).toContain(`'note'`);
    expect(f.AuditLog).toContain(`"entityId" IN (SELECT "id" FROM "Note"`);
    expect(f.CollabDoc).toBeUndefined(); // tabella esclusa dall'archivio: nessun filtro
  });

  it("i legami sono null-safe: una FK libera NULL non scarta la riga", () => {
    expect(f.NoteTask).toContain("NOT COALESCE((");
    expect(f.MoneyMovement).toContain("NOT COALESCE((");
  });

  it("catena di derivazioni: le spese seguono movimenti e conti", () => {
    expect(f.Expense).toContain(`"paidFromAccountId" IN (SELECT "id" FROM "MoneyAccount"`);
    expect(f.Expense).toContain(`"moneyMovementId" IN (SELECT "id" FROM "MoneyMovement"`);
    expect(f.Payment).toContain(`"moneyMovementId" IN (SELECT "id" FROM "MoneyMovement"`);
  });

  it("il task ha il suo criterio e segue workspace e colonna", () => {
    expect(f.Task).toContain(`"ownerId" IS NULL OR "ownerId" = 'utente1'`);
    expect(f.Task).toContain(`"workspaceId" IN (SELECT "id" FROM "KanbanWorkspace"`);
    expect(f.Task).toContain(`"columnId" IN (SELECT "id" FROM "KanbanColumn"`);
  });

  it("le cartelle usano la catena degli antenati (UNION: non si avvita su un ciclo)", () => {
    expect(f.NoteFolder).toContain("WITH RECURSIVE up");
    expect(f.NoteFolder).not.toContain("UNION ALL");
    expect(f.FileFolder).toContain(`FROM "FileFolder" f`);
  });

  it("un insieme di sole regole A non tocca i task", () => {
    const onlyA = buildPrivacyFilters("utente1", PRIVACY_RULES.filter((r) => r.class === "A"));
    expect(onlyA.Task).toBeUndefined();
    expect(onlyA.KanbanWorkspace).toBeUndefined();
    expect(onlyA.Note).toBeDefined();
  });

  it("un ciclo tra le regole lancia un errore che lo nomina", () => {
    const a: PrivacyRule = { table: "A", class: "A", visible: () => "TRUE", children: [{ table: "B", link: `"x" IN ({hidden})` }], why: "prova di ciclo" };
    const b: PrivacyRule = { table: "B", class: "A", visible: () => "TRUE", children: [{ table: "A", link: `"x" IN ({hidden})` }], why: "prova di ciclo" };
    expect(() => buildPrivacyFilters("u", [a, b])).toThrow(/Ciclo.*A.*B/);
  });
});

describe("summarizeExclusions", () => {
  it("divide per classe senza doppio conteggio e ignora le tabelle senza esclusioni", () => {
    const s = summarizeExclusions({
      sourceTotals: { Note: 5, Task: 4, Comment: 3, Client: 9 },
      copied: { Note: 3, Task: 2, Comment: 1, Client: 9 },
      excludedByA: { Note: 2, Comment: 1 },
    });
    expect(s.byTable).toEqual({ Note: 2, Task: 2, Comment: 2 });
    expect(s.byClass).toEqual({ A: 3, B: 3 });
    expect(s.total).toBe(6);
  });

  it("nessuna esclusione: nessun messaggio", () => {
    const s = summarizeExclusions({ sourceTotals: { Note: 1 }, copied: { Note: 1 }, excludedByA: {} });
    expect(s.total).toBe(0);
    expect(exclusionMessage(s)).toBeNull();
  });
});
