import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cleanExportFixtures,
  seedExportFixtures,
  seedPrivacyFixtures,
  type PrivacyFixtures,
  type SeedResult,
} from "@/tests/integration/export-seed";
import {
  assertPersonalColumnsClassified,
  assertPrivacyCovered,
  buildPrivacyFilters,
  copyOrganizationWithPrivacy,
  exclusionMessage,
  PRIVACY_RULES,
} from "./export.privacy";
import { clearOtherMembersPersonalData } from "./export.rewrite";
import { copyOrganizationRows, createScratchDatabase, type ScratchDatabase } from "./export.scratch";
import { planTables, type TablePlan } from "./export.tables";

/**
 * Test A/B della privacy: l'archivio dell'owner non contiene i dati privati
 * degli altri membri. Servono i tre URL e `PG_BIN_DIR`: se mancano il test
 * FALLISCE, non si salta. La RLS vera si vede quando `DATABASE_URL_APP` e'
 * il ruolo `hub_app`; senza, la lettura passa dal proprietario (stesso SQL).
 */
const env = (name: string) => {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} mancante: il test della privacy non si salta in silenzio`);
  return v;
};

const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
let plan: TablePlan[] = [];
let seed: SeedResult | null = null;
let fx: PrivacyFixtures;
let appUrl = "";
let exportUrl = "";
const scratches: ScratchDatabase[] = [];

async function withScratch<T>(s: ScratchDatabase, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: s.url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}
const scratchIds = (s: ScratchDatabase, table: string, where = "true") =>
  withScratch(s, async (c) => {
    const { rows } = await c.query(`SELECT "id" AS id FROM "${table}" WHERE ${where}`);
    return rows.map((r) => r.id as string);
  });
const scratchCount = (s: ScratchDatabase, table: string, where = "true") =>
  withScratch(s, async (c) => (await c.query(`SELECT count(*)::int AS n FROM "${table}" WHERE ${where}`)).rows[0].n as number);

async function newScratch(name: string): Promise<ScratchDatabase> {
  const s = await createScratchDatabase({ exportUrl, jobId: `${name}-${Date.now()}` });
  scratches.push(s);
  return s;
}
const id = (name: string) => fx.ids[name];
const sql = (v: string) => pg.escapeLiteral(v);

/** Ogni colonna di testo, json o array di testo del temporaneo: dove compare `needle`. */
async function findResidue(s: ScratchDatabase, needle: string): Promise<string[]> {
  return withScratch(s, async (c) => {
    const { rows: cols } = await c.query<{ t: string; c: string }>(
      `SELECT table_name AS t, column_name AS c FROM information_schema.columns
        WHERE table_schema = 'public' AND data_type IN ('text', 'character varying', 'jsonb', 'json', 'ARRAY')`,
    );
    const hits: string[] = [];
    for (const { t, c: col } of cols) {
      const { rows } = await c.query(`SELECT count(*)::int AS n FROM "${t}" WHERE "${col}"::text LIKE $1`, [`%${needle}%`]);
      if (rows[0].n > 0) hits.push(`${t}.${col}`);
    }
    return hits;
  });
}

beforeAll(async () => {
  appUrl = process.env.DATABASE_URL_APP?.trim() || env("DATABASE_URL");
  exportUrl = env("DATABASE_URL_EXPORT");
  env("PG_BIN_DIR");
  await owner.connect();
  plan = await planTables(owner);
  seed = await seedExportFixtures(owner, plan);
  fx = await seedPrivacyFixtures(owner, seed);
}, 180_000);

afterAll(async () => {
  for (const s of scratches) await s.drop().catch(() => undefined);
  await cleanExportFixtures(owner, seed, [...plan].reverse());
  await owner.end();
}, 120_000);

describe("registro e copertura", () => {
  it("assertPrivacyCovered passa sullo schema attuale", async () => {
    await expect(assertPrivacyCovered(owner)).resolves.toBeUndefined();
  });

  it("assertPersonalColumnsClassified passa e fallisce su una colonna nuova di Membership", async () => {
    await expect(assertPersonalColumnsClassified(owner)).resolves.toBeUndefined();
    await owner.query(`ALTER TABLE "Membership" ADD COLUMN "zzNuova" text`);
    try {
      await expect(assertPersonalColumnsClassified(owner)).rejects.toThrow(/Membership.zzNuova/);
    } finally {
      await owner.query(`ALTER TABLE "Membership" DROP COLUMN "zzNuova"`);
    }
  });

  it("un registro senza la voce Communication fa fallire assertPrivacyCovered", async () => {
    await expect(assertPrivacyCovered(owner, PRIVACY_RULES.filter((r) => r.table !== "Communication"))).rejects.toThrow(/Communication/);
  });

  it("un registro senza la voce Note fa fallire assertPrivacyCovered", async () => {
    await expect(assertPrivacyCovered(owner, PRIVACY_RULES.filter((r) => r.table !== "Note"))).rejects.toThrow(/Note\.isPublic/);
  });

  it("una Note senza il figlio NoteTask (FK) fa fallire assertPrivacyCovered", async () => {
    // NoteTask segue anche il Task: si toglie da entrambi i padri per lasciarlo senza filtro.
    const rules = PRIVACY_RULES.map((r) =>
      r.table === "Note" || r.table === "Task" ? { ...r, children: (r.children ?? []).filter((c) => c.table !== "NoteTask") } : r,
    );
    await expect(assertPrivacyCovered(owner, rules)).rejects.toThrow(/NoteTask.*chiave esterna verso Note/);
  });

  it("una tabella nuova con una colonna di appartenenza fa fallire assertPrivacyCovered", async () => {
    await owner.query(`CREATE TABLE "ZzPrivata" (id text primary key, "isPublic" boolean)`);
    try {
      await expect(assertPrivacyCovered(owner)).rejects.toThrow(/ZzPrivata\.isPublic/);
    } finally {
      await owner.query(`DROP TABLE IF EXISTS "ZzPrivata"`);
    }
  });

  it("un filtro non chiuso sui figli fa fallire il commit della copia", async () => {
    const s = await newScratch("aperto");
    const filters = buildPrivacyFilters(fx.O);
    await expect(
      copyOrganizationRows({ appUrl, scratch: s, organizationId: fx.org, plan, rowFilters: { Note: filters.Note } }),
    ).rejects.toThrow(/foreign key/);
  }, 120_000);
});

describe("l'owner O esporta l'azienda B", () => {
  let s: ScratchDatabase;
  let result: Awaited<ReturnType<typeof copyOrganizationWithPrivacy>>;
  let before: Record<string, number> = {};

  const sourceCounts = async () => {
    const out: Record<string, number> = {};
    for (const { table, kind } of plan) {
      if (kind !== "organization") continue;
      out[table] = (await owner.query(`SELECT count(*)::int AS n FROM "${table}" WHERE "organizationId" = $1`, [fx.org])).rows[0].n;
    }
    return out;
  };

  beforeAll(async () => {
    before = await sourceCounts();
    await owner.query(`UPDATE "Membership" SET "taxCode" = 'TAXCODEO', "iban" = 'IT60IBANO', "phone" = 'PHONEO' WHERE id = $1`, [id("mO")]);
    s = await newScratch("owner");
    result = await copyOrganizationWithPrivacy({ appUrl, scratch: s, organizationId: fx.org, plan, exporterId: fx.O });
  }, 180_000);

  it("la nota privata di un member non e' nell'archivio dell'owner (nemmeno con notes: manage)", async () => {
    // O ha un UserModuleAccess notes=manage (seed): privacy vera, il bypass non entra.
    expect((await owner.query(`SELECT 1 FROM "UserModuleAccess" WHERE module = 'notes' AND level = 'manage' AND id = $1`, [id("accessNotes")])).rowCount).toBe(1);
    const notes = await scratchIds(s, "Note");
    expect(notes).not.toContain(id("noteM1"));
    expect(notes).not.toContain(`${seed!.prefix}-Note-b`); // privata di un autore qualunque
    expect(notes).toEqual(expect.arrayContaining([id("noteShared"), id("noteO"), id("notePublicM1")]));
    const noteM1 = sql(id("noteM1"));
    expect(await scratchCount(s, "NoteTask", `"noteId" = ${noteM1}`)).toBe(0);
    for (const t of ["Attachment", "Comment", "TagAssignment", "TimelineEvent", "AuditLog"]) {
      expect(await scratchCount(s, t, `"entityId" = ${noteM1}`), t).toBe(0);
    }
  });

  it("il testo privato non c'e' in nessuna colonna del temporaneo", async () => {
    expect(await findResidue(s, fx.secret)).toEqual([]);
    // Le colonne personali di Membership e UserProfile restano dopo la copia: le azzera il task 4.
    expect(await findResidue(s, "TAXCODEM1")).not.toEqual([]);
    await withScratch(s, (c) => clearOtherMembersPersonalData(c, fx.O));
    expect(await findResidue(s, "TAXCODEM1")).toEqual([]);
    expect(await findResidue(s, "IT123M1")).toEqual([]);
    for (const v of ["IT60IBANM1", "PHONEM1", "Via M1 1"]) expect(await findResidue(s, v), v).toEqual([]);
    expect(await findResidue(s, "IT60IBANO")).toEqual(["Membership.iban"]);
    expect(await findResidue(s, "PHONEO")).toEqual(["Membership.phone"]);
    expect(await findResidue(s, "k/firma-m1")).toEqual([]);
    expect(await findResidue(s, "TAXCODEO")).toEqual(["Membership.taxCode"]); // le colonne dell'esportatore restano
  }, 120_000);

  it("i privati dell'esportatore e quelli condivisi con lui ci sono", async () => {
    expect(await scratchIds(s, "Note")).toEqual(expect.arrayContaining([id("noteO"), id("noteShared")]));
    expect(await scratchIds(s, "AuditLog")).toContain(id("auditNoteO"));
    expect(await scratchIds(s, "PersonalClient")).toEqual([id("pcO")]);
    expect(await scratchIds(s, "MoneyAccount")).toEqual(expect.arrayContaining([id("accO"), id("accCompany")]));
    expect(await scratchIds(s, "MoneyMovement")).toContain(id("mmO"));
    expect(await scratchIds(s, "Task")).toEqual(expect.arrayContaining([id("taskOwnO"), id("taskInWsPub")]));
    expect(await scratchIds(s, "Notification")).toEqual([id("nfO")]);
    expect(await scratchIds(s, "EmailAccount")).toEqual([id("emO"), id("emODetached")].sort());
    expect(await scratchIds(s, "ApiToken")).toEqual([id("tkO")]);
  });

  it("cartelle, file e finanza personale degli altri sono fuori", async () => {
    expect(await scratchIds(s, "NoteFolder")).toEqual([id("folderPublic")]);
    expect(await scratchIds(s, "FileFolder")).not.toContain(id("fileFolderM1"));
    expect(await scratchIds(s, "Attachment")).not.toContain(id("attFileM1"));
    expect(await scratchIds(s, "Attachment")).toContain(id("attFileRoot"));
    for (const t of ["PersonalInvoice", "PersonalTaxPayment"]) expect(await scratchCount(s, t), t).toBe(0);
    expect(await scratchIds(s, "MoneyAccount")).not.toContain(id("accM1"));
    const movements = await scratchIds(s, "MoneyMovement");
    expect(movements).not.toContain(id("mmM1"));
    expect(movements).not.toContain(id("mmM1Invoice"));
    expect(await scratchCount(s, "Expense", `id = ${sql(id("exM1"))}`)).toBe(0);
    expect(await scratchCount(s, "Payment", `id = ${sql(id("payM1"))}`)).toBe(0);
    expect(await scratchCount(s, "AuditLog", `"entityId" IN (${sql(id("accM1"))}, ${sql(id("tkM1"))})`)).toBe(0);
  });

  it("task e workspace privati di altri sono fuori, con i figli (classe B)", async () => {
    const tasks = await scratchIds(s, "Task");
    expect(tasks).not.toContain(id("taskM1"));
    expect(tasks).not.toContain(id("taskInWsM1"));
    expect(await scratchCount(s, "Subtask", `"taskId" = ${sql(id("taskM1"))}`)).toBe(0);
    expect(await scratchCount(s, "TaskTimeEntry", `"taskId" = ${sql(id("taskM1"))}`)).toBe(0);
    expect(await scratchCount(s, "Comment", `"entityId" = ${sql(id("taskM1"))}`)).toBe(0);
    expect(await scratchCount(s, "NoteTask", `"taskId" = ${sql(id("taskM1"))}`)).toBe(0);
    expect(await scratchIds(s, "KanbanWorkspace")).not.toContain(id("wsM1"));
    expect(await scratchIds(s, "KanbanWorkspace")).toContain(id("wsPub"));
    expect(await scratchIds(s, "KanbanColumn")).not.toContain(id("colM1"));
    expect(await scratchIds(s, "KanbanColumn")).toContain(id("colPub"));
  });

  it("una nota visibile in una cartella nascosta resta, senza cartella", async () => {
    const rows = await withScratch(s, async (c) =>
      (await c.query(`SELECT id, "folderId" FROM "Note" WHERE id IN ($1, $2)`, [id("noteInHidden"), id("noteInHiddenChild")])).rows,
    );
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r.folderId).toBeNull();
  });

  it("nessun file privato nell'elenco dei file", async () => {
    const keys = await withScratch(s, async (c) => (await c.query(`SELECT "storageKey" FROM "Attachment"`)).rows.map((r) => r.storageKey));
    expect(keys).not.toContain(fx.keyNoteM1);
    expect(keys).not.toContain(fx.keyFileM1);
  });

  it("le email della casella personale di M1 non sono nell'archivio dell'owner, quelle abbinate a un cliente si", async () => {
    const comms = await scratchIds(s, "Communication");
    expect(comms).not.toContain(id("commM1Private"));
    // Casella scollegata di O: la sua email non abbinata, sincronizzata da M1, non entra.
    expect(comms).not.toContain(id("commDetachedViaM1"));
    expect(comms).toEqual(expect.arrayContaining([id("commM1Matched"), id("commOUnmatched")]));
    const private1 = sql(id("commM1Private"));
    for (const t of ["Attachment", "AuditLog"]) {
      expect(await scratchCount(s, t, `"entityId" = ${private1}`), t).toBe(0);
    }
    const keys = await withScratch(s, async (c) => (await c.query(`SELECT "storageKey" FROM "Attachment"`)).rows.map((r) => r.storageKey));
    expect(keys).not.toContain(`k/${seed!.prefix}/allegato-email-m1`);
    expect(await findResidue(s, fx.secret)).toEqual([]);
  });

  it("righe copiate + escluse = righe in origine, e le esclusioni stanno solo nelle tabelle della privacy", async () => {
    const filtered = new Set(Object.keys(buildPrivacyFilters(fx.O)));
    for (const [table, total] of Object.entries(result.sourceTotals)) {
      const excluded = total - (result.copied[table] ?? 0);
      if (!filtered.has(table)) expect(excluded, table).toBe(0);
      else expect(excluded, table).toBeGreaterThanOrEqual(0);
      expect(result.exclusions.byTable[table] ?? 0, table).toBe(excluded);
    }
    // I totali d'origine sono quelli veri del database.
    for (const [table, n] of Object.entries(before)) expect(result.sourceTotals[table], table).toBe(n);
    // La copia e' in sola lettura: l'origine non e' cambiata.
    expect(await sourceCounts()).toEqual(before);
    // Membership non perde righe (le colonne le azzera il task 4).
    expect(result.copied.Membership).toBe(result.sourceTotals.Membership);
  });

  it("le esclusioni sono un risultato strutturato per classe, senza contenuti", async () => {
    const ex = result.exclusions;
    expect(ex.byTable.Note).toBe(2); // la nota di M1 e quella base, privata di un autore qualunque
    expect(ex.byTable.Task).toBe(2); // il task privato di M1 e quello nel suo workspace privato
    expect(ex.byTable.KanbanWorkspace).toBe(1);
    expect(ex.byClass.A).toBeGreaterThan(0);
    expect(ex.byClass.B).toBeGreaterThan(0);
    expect(ex.byClass.A + ex.byClass.B).toBe(ex.total);
    expect(ex.total).toBe(Object.values(ex.byTable).reduce((a, b) => a + b, 0));
    expect(JSON.stringify(ex)).not.toContain(fx.secret);
    expect(exclusionMessage(ex)).toMatch(/Non sono inclusi \d+ elementi privati di altri membri/);
    // Nessuna riga di classe B nelle tabelle dei dati di sola classe A.
    expect(ex.byTable.PersonalClient).toBeGreaterThan(0);
  });
});

describe("un member esporta (il filtro non dipende dal ruolo)", () => {
  it("M1 ha le sue cose e quelle condivise, e non quelle di O", async () => {
    const s = await newScratch("m1");
    const { exclusions } = await copyOrganizationWithPrivacy({ appUrl, scratch: s, organizationId: fx.org, plan, exporterId: fx.M1 });
    const notes = await scratchIds(s, "Note");
    expect(notes).toEqual(expect.arrayContaining([id("noteM1"), id("noteShared"), id("notePublicM1")]));
    expect(notes).not.toContain(id("noteO"));
    expect(await scratchIds(s, "NoteTask")).toEqual(expect.arrayContaining([id("noteTaskM1"), id("noteTaskTaskM1")]));
    expect(await scratchIds(s, "PersonalClient")).toEqual([id("pcM1")]);
    expect(await scratchIds(s, "MoneyAccount")).toEqual(expect.arrayContaining([id("accM1"), id("accCompany")]));
    expect(await scratchIds(s, "MoneyAccount")).not.toContain(id("accO"));
    expect(await scratchIds(s, "Expense")).toContain(id("exM1"));
    expect(await scratchIds(s, "Task")).toEqual(expect.arrayContaining([id("taskM1"), id("taskInWsM1")]));
    expect(await scratchIds(s, "Task")).not.toContain(id("taskOwnO"));
    expect(await scratchIds(s, "KanbanWorkspace")).toContain(id("wsM1"));
    // CollabDoc non si copia mai (tabella esclusa): la sorgente ha le righe di B, il temporaneo nessuna.
    expect(await scratchCount(s, "CollabDoc")).toBe(0);
    // La sua casella: le sue email non abbinate ci sono, quelle non abbinate di O no.
    expect(await scratchIds(s, "Communication")).toEqual(expect.arrayContaining([id("commM1Private"), id("commM1Matched")]));
    expect(await scratchIds(s, "Communication")).not.toContain(id("commOUnmatched"));
    // Le cartelle di M1 (private sue) ci sono tutte, anche la figlia.
    expect(await scratchIds(s, "NoteFolder")).toEqual(expect.arrayContaining([id("folderM1"), id("folderChild")]));
    expect(await scratchIds(s, "Note")).toEqual(expect.arrayContaining([id("noteInHidden")]));
    expect(await scratchCount(s, "Note", `id = ${sql(id("noteInHidden"))} AND "folderId" = ${sql(id("folderM1"))}`)).toBe(1);
    expect(exclusions.total).toBeGreaterThan(0);
  }, 180_000);
});
