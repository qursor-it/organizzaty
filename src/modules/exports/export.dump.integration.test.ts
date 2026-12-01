import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pgTool, runPgTool } from "@/lib/pg-tools";
import {
  cleanExportFixtures,
  seedExportFixtures,
  seedPrivacyFixtures,
  type PrivacyFixtures,
  type SeedResult,
} from "@/tests/integration/export-seed";
import { ARCHIVE_ORGANIZATION_ID, dumpScratch } from "./export.dump";
import { buildManifest, ARCHIVE_OWNER_ID, validateArchiveManifest } from "./export.manifest";
import { copyOrganizationWithPrivacy } from "./export.privacy";
import { applyArchiveRules, rewriteIds } from "./export.rewrite";
import { createScratchDatabase, type ScratchDatabase } from "./export.scratch";
import { planTables, type TablePlan } from "./export.tables";

/**
 * Il dump del database temporaneo, costruito con la catena vera (copia con
 * privacy, riscrittura degli id, regole dell'archivio) e ripristinato in un
 * cluster Postgres nuovo, senza i ruoli del cloud, come fa il desktop. Servono
 * `DATABASE_URL`, `DATABASE_URL_EXPORT` e `PG_BIN_DIR`: se mancano il test
 * FALLISCE, non si salta.
 */
const env = (name: string) => {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} mancante: il test del dump non si salta in silenzio`);
  return v;
};

const BIN = () => env("PG_BIN_DIR");
const exe = (tool: string) => join(BIN(), process.platform === "win32" ? `${tool}.exe` : tool);

const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
let plan: TablePlan[] = [];
let seed: SeedResult | null = null;
let fx: PrivacyFixtures;
let scratch: ScratchDatabase | null = null;
let tmp = "";
let dumpFile = "";
let facts: Awaited<ReturnType<typeof dumpScratch>>;
let forcedBeforeDump: number | null = null;

// Il cluster nuovo per il ripristino.
let pgdata = "";
let port = 0;
let clusterRunning = false;
const clusterUrl = (database: string) => `postgresql://hub:prova@127.0.0.1:${port}/${database}`;

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

async function withClient<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** Righe di ogni tabella di `public`, per nome. */
async function counts(url: string): Promise<Record<string, number>> {
  return withClient(url, async (c) => {
    // Il temporaneo e' FORCE dopo il dump: serve il contesto d'azienda anche al proprietario.
    await c.query(`SELECT set_config('app.organization_id', $1, false)`, [ARCHIVE_ORGANIZATION_ID]);
    const { rows: tables } = await c.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`,
    );
    const out: Record<string, number> = {};
    for (const { tablename } of tables) {
      out[tablename] = (await c.query(`SELECT count(*)::int AS n FROM ${pg.escapeIdentifier(tablename)}`)).rows[0].n;
    }
    return out;
  });
}

/** `pg_dump --schema-only` con le stesse opzioni su entrambi i lati, senza i commenti `-- Dumped by`. */
async function schemaOf(url: string): Promise<string> {
  const chunks: Buffer[] = [];
  const sink = new Writable({
    write(chunk, _enc, done) {
      chunks.push(Buffer.from(chunk));
      done();
    },
  });
  await pgTool("pg_dump", ["--schema-only", "--no-owner", "--no-acl"], { url, stdout: sink });
  return Buffer.concat(chunks)
    .toString("utf8")
    .split(/\r?\n/)
    .filter((l) => !l.startsWith("-- Dumped by") && !l.startsWith("-- Dumped from") && !/^\\(un)?restrict /.test(l))
    .join("\n");
}

beforeAll(async () => {
  const appUrl = process.env.DATABASE_URL_APP?.trim() || env("DATABASE_URL");
  const exportUrl = env("DATABASE_URL_EXPORT");
  env("PG_BIN_DIR");
  tmp = mkdtempSync(join(tmpdir(), "qb-dump-"));
  dumpFile = join(tmp, "dump.backup");
  await owner.connect();
  plan = await planTables(owner);
  seed = await seedExportFixtures(owner, plan);
  fx = await seedPrivacyFixtures(owner, seed);

  // La catena dell'esportazione, nell'ordine del job.
  scratch = await createScratchDatabase({ exportUrl, jobId: `dump-${Date.now()}` });
  await copyOrganizationWithPrivacy({ appUrl, scratch, organizationId: fx.org, plan, exporterId: fx.O });
  await withClient(scratch.url, async (c) => {
    await rewriteIds(c, {
      oldOrganizationId: fx.org,
      newOrganizationId: ARCHIVE_ORGANIZATION_ID,
      oldOwnerId: fx.O,
      newOwnerId: ARCHIVE_OWNER_ID,
    });
    await applyArchiveRules(c, ARCHIVE_OWNER_ID);
    // Lo stato reale delle tabelle al momento del dump: dopo il caricamento sono NO FORCE.
    const { rows } = await c.query(`SELECT count(*)::int AS n FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relforcerowsecurity`);
    forcedBeforeDump = rows[0].n;
  });
  facts = await dumpScratch(scratch, dumpFile);

  // Cluster nuovo, come lo crea l'installazione che importa (check-export.mjs).
  pgdata = join(tmp, "pg");
  port = await freePort();
  writeFileSync(join(tmp, "pw"), "prova");
  execFileSync(
    exe("initdb"),
    ["-D", pgdata, "-U", "hub", "-A", "scram-sha-256", `--pwfile=${join(tmp, "pw")}`, "-E", "UTF8", "--locale=C", "--lc-ctype=en-US"],
    { stdio: "ignore" },
  );
  execFileSync(exe("pg_ctl"), ["start", "-w", "-D", pgdata, "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c timezone=UTC`], {
    stdio: "ignore",
  });
  clusterRunning = true;
  await withClient(clusterUrl("postgres"), (c) => c.query("CREATE DATABASE hub"));
}, 300_000);

afterAll(async () => {
  if (clusterRunning) {
    try {
      execFileSync(exe("pg_ctl"), ["stop", "-m", "fast", "-w", "-D", pgdata], { stdio: "ignore" });
    } catch {
      /* gia' fermo */
    }
  }
  if (scratch) await scratch.drop().catch(() => undefined);
  await cleanExportFixtures(owner, seed, [...plan].reverse());
  await owner.end();
  rmSync(tmp, { recursive: true, force: true });
}, 120_000);

describe("dumpScratch", () => {
  it("scrive un dump leggibile, con i dati del manifest", async () => {
    expect(statSync(dumpFile).size).toBeGreaterThan(0);
    expect(facts.lastMigration).toMatch(/^\d{14}_/);
    expect(facts.collation.collate).toBeTruthy();
    expect(facts.collation.ctype).toBeTruthy();
    // Il manifest costruito con questi dati e' valido per il validatore condiviso.
    const manifest = buildManifest({ appVersion: "0.1.0", ...facts, createdAt: new Date() });
    expect(validateArchiveManifest(JSON.parse(JSON.stringify(manifest)))).toMatchObject({ ok: true });
  });

  it("dopo il caricamento le tabelle sono NO FORCE: il dump le rimette FORCE come nel cloud", async () => {
    expect(forcedBeforeDump).toBe(0);
    const { stdout } = await runPgTool("pg_restore", ["-f", "-", dumpFile]);
    expect(stdout).toMatch(/ALTER TABLE ONLY? ?"?\w*"?.*FORCE ROW LEVEL SECURITY|FORCE ROW LEVEL SECURITY/);
  });

  it("contiene le policy e nessun proprietario ne' GRANT verso i ruoli del cloud", async () => {
    const list = await runPgTool("pg_restore", ["--list", dumpFile]);
    expect(list.stdout).toContain("POLICY");
    // Nell'intestazione (righe con `;`) resta il nome del database temporaneo; nelle voci non c'e' nessun ruolo hub_export.
    const entries = list.stdout.split(/\r?\n/).filter((l) => !l.startsWith(";"));
    expect(entries.join("\n")).not.toContain("hub_export");
    const { stdout: sql } = await runPgTool("pg_restore", ["-f", "-", dumpFile]);
    expect(sql).toContain("CREATE POLICY");
    expect(sql).not.toContain("hub_export");
    // Il proprietario e' il ruolo predefinito, che esiste ovunque.
    const owners = [...sql.matchAll(/OWNER TO (\S+);/g)].map((m) => m[1]);
    expect(owners.length).toBeGreaterThan(50);
    expect(new Set(owners)).toEqual(new Set(["pg_database_owner"]));
    expect(sql).not.toMatch(/^GRANT /m);
    expect(sql).not.toMatch(/\bhub_(export|app|platform)\b/);
  });

  it("l'URL sbagliato fallisce con il testo dell'errore dello strumento", async () => {
    const bad = `postgresql://hub:x@127.0.0.1:1/hub`;
    await expect(pgTool("psql", ["-c", "select 1"], { url: bad })).rejects.toThrow(/psql terminato con codice \d+:[\s\S]*(connection|connessione)/i);
  });

  it("si ripristina in un database vuoto di un cluster senza i ruoli del cloud", async () => {
    const roles = await withClient(clusterUrl("postgres"), (c) =>
      c.query(`SELECT rolname FROM pg_roles WHERE rolname IN ('hub_app', 'hub_platform', 'hub_export')`),
    );
    expect(roles.rowCount).toBe(0);

    await pgTool("pg_restore", ["--single-transaction", "-d", "hub", dumpFile], { url: clusterUrl("hub") });

    // Stesse righe, tabella per tabella.
    expect(await counts(clusterUrl("hub"))).toEqual(await counts(scratch!.url));
    const org = await withClient(clusterUrl("hub"), (c) => c.query(`SELECT id FROM "Organization"`));
    expect(org.rows.map((r) => r.id)).toEqual([ARCHIVE_ORGANIZATION_ID]);
    const owners = await withClient(clusterUrl("hub"), (c) =>
      c.query(`SELECT "userId" FROM "Membership" WHERE role = 'owner' AND "organizationId" = $1`, [ARCHIVE_ORGANIZATION_ID]),
    );
    expect(owners.rows.map((r) => r.userId)).toContain(ARCHIVE_OWNER_ID);
  }, 120_000);

  it("lo schema del ripristinato e' identico a quello del cloud", async () => {
    const restored = await schemaOf(clusterUrl("hub"));
    const source = await schemaOf(env("DATABASE_URL"));
    expect(restored.length).toBeGreaterThan(1000);
    expect(restored).toBe(source);
  }, 120_000);
});
