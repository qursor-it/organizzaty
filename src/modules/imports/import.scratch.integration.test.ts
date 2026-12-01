import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { afterAll, describe, expect, it } from "vitest";
import yauzl from "yauzl";
import { buildDesktopArchive, type DesktopArchiveOptions } from "@/tests/fixtures/desktop-archive";
import { connect } from "@/modules/exports/export.scratch";
import { listMigrations, MULTI_ORG_FIRST } from "./import.migrations";
import {
  createImportScratch,
  dropImportScratch,
  buildScratchSchema,
  loadDumpData,
  upgradeScratch,
  verifySchema,
  type ImportScratch,
} from "./import.scratch";

/**
 * Richiede DATABASE_URL_EXPORT e il database di
 * servizio dei fixture. I temporanei si tolgono sempre.
 */
const suffix = `${Date.now()}`;
const temps: string[] = [];
const scratches: string[] = [];

type Built = { dump: string; last: string; collation: { collate: string; ctype: string }; counts: Record<string, number> };

/** Costruisce l'archivio e ne estrae `dump.backup`. */
async function build(opts: DesktopArchiveOptions): Promise<Built> {
  const dir = await mkdtemp(join(tmpdir(), "import-scratch-test-"));
  temps.push(dir);
  const r = await buildDesktopArchive({ ...opts, outPath: join(dir, "a.zip") });
  const dump = join(dir, "dump.backup");
  await new Promise<void>((resolve, reject) => {
    yauzl.open(r.zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err);
      zip.on("entry", (entry: yauzl.Entry) => {
        if (entry.fileName !== "dump.backup") return zip.readEntry();
        zip.openReadStream(entry, (e, stream) => {
          if (e || !stream) return reject(e);
          pipeline(stream, createWriteStream(dump)).then(() => resolve(), reject);
        });
      });
      zip.on("error", reject);
      zip.readEntry();
    });
  });
  const c = r.manifest.collation as { collate: string; ctype: string };
  return { dump, last: r.manifest.lastMigration as string, collation: c, counts: r.expected.tableCounts };
}

async function newScratch(jobId: string): Promise<ImportScratch> {
  const s = await createImportScratch(`${jobId}${suffix}`);
  scratches.push(s.name);
  return s;
}

/** Schema dalle nostre migration fino a quella dell'archivio, poi i dati. */
async function load(s: ImportScratch, b: Built): Promise<void> {
  await buildScratchSchema(s, b.last, await listMigrations());
  await loadDumpData(s, b.dump);
}

async function count(s: ImportScratch, table: string): Promise<number> {
  const c = await connect(s.url);
  try {
    return Number((await c.query(`SELECT count(*) FROM "${table}"`)).rows[0].count);
  } finally {
    await c.end();
  }
}

async function one(s: ImportScratch, sql: string): Promise<number> {
  const c = await connect(s.url);
  try {
    return Number((await c.query(sql)).rows[0].n);
  } finally {
    await c.end();
  }
}

async function exists(name: string): Promise<boolean> {
  const c = await connect(process.env.DATABASE_URL_EXPORT!);
  try {
    return (await c.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [name])).rowCount === 1;
  } finally {
    await c.end();
  }
}

afterAll(async () => {
  for (const n of scratches) await dropImportScratch(n).catch(() => undefined);
  for (const d of temps) await rm(d, { recursive: true, force: true }).catch(() => undefined);
}, 120_000);

describe("database temporaneo dell'importazione", () => {
  it("il dump base si ripristina e i conteggi sono giusti (non zero)", async () => {
    const b = await build({});
    const s = await newScratch("base");
    await load(s, b);
    for (const [table, n] of Object.entries(b.counts)) {
      expect(await count(s, table)).toBe(n);
    }
    expect(b.counts.Client).toBeGreaterThan(0);
    await upgradeScratch(s, await listMigrations());
    await verifySchema(s);
  }, 240_000);

  it("un archivio piu' vecchio si porta alla migration corrente e lo schema coincide", async () => {
    const b = await build({ lastMigration: MULTI_ORG_FIRST });
    const s = await newScratch("old");
    await load(s, b);
    const applied = await upgradeScratch(s, await listMigrations());
    expect(applied.length).toBeGreaterThan(0);
    await verifySchema(s);
  }, 240_000);

  it("le righe di _prisma_migrations dell'archivio non si caricano: le migration successive si applicano comunque", async () => {
    const b = await build({ lastMigration: MULTI_ORG_FIRST, extraMigrationRows: true });
    const s = await newScratch("migrows");
    await load(s, b);
    const all = await listMigrations();
    expect(await one(s, `SELECT count(*) AS n FROM "_prisma_migrations" WHERE migration_name > '${MULTI_ORG_FIRST}'`)).toBe(0);
    const applied = await upgradeScratch(s, all);
    expect(applied).toEqual(all.slice(all.indexOf(MULTI_ORG_FIRST) + 1));
    await verifySchema(s);
  }, 240_000);

  it("un dump troncato e' corrupt e il temporaneo sparisce", async () => {
    const b = await build({ corruptDump: true });
    const s = await newScratch("corrupt");
    await expect(load(s, b)).rejects.toMatchObject({ importCode: "corrupt" });
    expect(await exists(s.name)).toBe(false);
  }, 240_000);

  it("dump ostile: la colonna in piu' e' corrupt e nessun oggetto ostile esiste nel temporaneo", async () => {
    const b = await build({ hostile: true });
    const s = await newScratch("hostile");
    await buildScratchSchema(s, b.last, await listMigrations());
    const absent = async () => {
      expect(await one(s, `SELECT count(*) AS n FROM pg_proc WHERE proname = 'hostile_fn'`)).toBe(0);
      expect(await one(s, `SELECT count(*) AS n FROM pg_trigger WHERE tgname = 'hostile_trg'`)).toBe(0);
      expect(await one(s, `SELECT count(*) AS n FROM pg_views WHERE viewname = 'hostile_view'`)).toBe(0);
      expect(await one(s, `SELECT count(*) AS n FROM pg_policies WHERE policyname = 'hostile_policy'`)).toBe(0);
      expect(await one(s, `SELECT count(*) AS n FROM information_schema.columns WHERE column_name = 'hostile_extra'`)).toBe(0);
    };
    await absent();
    await expect(loadDumpData(s, b.dump)).rejects.toMatchObject({ importCode: "corrupt" });
    expect(await exists(s.name)).toBe(false);
  }, 240_000);

  it("righe che puntano a un padre fuori dall'archivio sono corrupt quando si rimettono le chiavi esterne", async () => {
    const b = await build({ orphanRefs: true });
    const s = await newScratch("orphan");
    await buildScratchSchema(s, b.last, await listMigrations());
    await expect(loadDumpData(s, b.dump)).rejects.toMatchObject({ importCode: "corrupt" });
    expect(await exists(s.name)).toBe(false);
  }, 240_000);

  it("oltre il tetto dei byte decompressi e' archive-too-large", async () => {
    const b = await build({});
    const s = await newScratch("big");
    await buildScratchSchema(s, b.last, await listMigrations());
    await expect(loadDumpData(s, b.dump, { maxBytes: 100 })).rejects.toMatchObject({ importCode: "archive-too-large" });
  }, 240_000);

  it("dropImportScratch e' idempotente e due job usano database diversi", async () => {
    const a = await newScratch("job-a");
    const b = await newScratch("job-b");
    expect(a.name).not.toBe(b.name);
    expect(a.name.startsWith("hub_import_")).toBe(true);
    expect(a.name.length).toBeLessThanOrEqual(63);
    await dropImportScratch(a.name);
    await dropImportScratch(a.name);
    expect(await exists(a.name)).toBe(false);
    expect(await exists(b.name)).toBe(true);
  }, 60_000);
});
