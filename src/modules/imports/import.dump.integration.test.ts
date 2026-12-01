import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import { from as copyFrom } from "pg-copy-streams";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runPgTool } from "@/lib/pg-tools";
import { readDumpToc, streamTableData, tableDataEntries, type DumpToc } from "./import.dump";

/** Richiede DATABASE_URL di un superutente (hub-verify-pg). I database c3_dump_* si tolgono sempre. */
const suffix = `${Date.now()}`;
const srcName = `c3_dump_src_${suffix}`;
const dstName = `c3_dump_dst_${suffix}`;
const bombName = `c3_dump_bomb_${suffix}`;

const base = new URL(process.env.DATABASE_URL!);
base.search = "";
const urlFor = (db: string) => {
  const u = new URL(base.toString());
  u.pathname = `/${db}`;
  return u.toString();
};
const admin = () => new pg.Client({ connectionString: urlFor("postgres") });

const SCHEMA = `
  CREATE TABLE public.texts (id int PRIMARY KEY, t text, n text);
  CREATE TABLE public.blobs (id int PRIMARY KEY, b bytea, j jsonb, a int[]);
  CREATE TABLE public.big (id int PRIMARY KEY, v text);
  CREATE TABLE public."QuotePdf" ("Id" int PRIMARY KEY, "weird""col" text);
`;

let dir: string;
let dumpGz: string;
let dumpRaw: string;
let tocGz: DumpToc;

async function dumpOf(db: string, file: string, extra: string[] = []) {
  await runPgTool("pg_dump", ["-Fc", ...extra, "-f", file, urlFor(db)]);
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "c3-dump-"));
  const a = admin();
  await a.connect();
  for (const n of [srcName, dstName, bombName]) await a.query(`CREATE DATABASE "${n}"`);
  await a.end();
  for (const n of [dstName, srcName, bombName]) {
    const c = new pg.Client({ connectionString: urlFor(n) });
    await c.connect();
    await c.query(SCHEMA);
    if (n === srcName) {
      await c.query(
        `INSERT INTO texts VALUES (1, E'a\\tb\\nc\\\\d è中\u{1F600}', NULL), (2, NULL, ''), (3, E'\\\\.', E'\\\\N')`,
      );
      await c.query(
        `INSERT INTO blobs VALUES (1, '\\xdeadbeef00ff', '{"k":[1,2,{"x":null}]}', '{1,NULL,3}'), (2, NULL, NULL, '{}')`,
      );
      await c.query(`INSERT INTO big SELECT g, md5(g::text) || repeat('x', 40) FROM generate_series(1, 10000) g`);
      await c.query(`INSERT INTO "QuotePdf" VALUES (1, 'q'), (2, NULL)`);
    }
    if (n === bombName) await c.query(`INSERT INTO big SELECT 1, repeat('A', 50*1024*1024)`);
    await c.end();
  }
  dumpGz = join(dir, "gz.backup");
  dumpRaw = join(dir, "raw.backup");
  await dumpOf(srcName, dumpGz);
  await dumpOf(srcName, dumpRaw, ["-Z0"]);
  tocGz = await readDumpToc(dumpGz);
}, 120_000);

afterAll(async () => {
  const a = admin();
  await a.connect();
  for (const n of [srcName, dstName, bombName]) {
    await a.query(`DROP DATABASE IF EXISTS "${n}" WITH (FORCE)`).catch(() => undefined);
  }
  await a.end();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const q = (s: string) => `"${s.replace(/"/g, '""')}"`;

async function roundTrip(file: string) {
  const toc = await readDumpToc(file);
  const tables = tableDataEntries(toc);
  expect(tables.map((t) => t.table).sort()).toEqual(["QuotePdf", "big", "blobs", "texts"]);
  const dst = new pg.Client({ connectionString: urlFor(dstName) });
  await dst.connect();
  const src = new pg.Client({ connectionString: urlFor(srcName) });
  await src.connect();
  try {
    await dst.query('TRUNCATE texts, blobs, big, "QuotePdf"');
    for (const t of tables) {
      const sql = `COPY public.${q(t.table)} (${t.columns.map(q).join(", ")}) FROM STDIN`;
      await pipeline(streamTableData(file, toc, t.entry, { maxBytes: 100 * 1024 * 1024 }), dst.query(copyFrom(sql)));
      const order = q(t.columns[0]);
      const a = await src.query(`SELECT * FROM public.${q(t.table)} ORDER BY ${order}`);
      const b = await dst.query(`SELECT * FROM public.${q(t.table)} ORDER BY ${order}`);
      expect(b.rows).toEqual(a.rows);
      expect(b.rowCount).toBe(a.rowCount);
    }
  } finally {
    await dst.end();
    await src.end();
  }
}

describe("lettore del dump custom", () => {
  it("riproduce le righe (gzip)", async () => {
    expect(tocGz.compression).toBe("gzip");
    await roundTrip(dumpGz);
  }, 120_000);

  it("riproduce le righe (-Z0)", async () => {
    expect((await readDumpToc(dumpRaw)).compression).toBe("none");
    await roundTrip(dumpRaw);
  }, 120_000);

  it("rifiuta un file troncato", async () => {
    const buf = await readFile(dumpGz);
    const cut = join(dir, "cut.backup");
    await writeFile(cut, buf.subarray(0, 200));
    await expect(readDumpToc(cut)).rejects.toMatchObject({ importCode: "corrupt" });
  });

  it.each([
    ["gzip", () => dumpGz],
    ["-Z0", () => dumpRaw],
  ])("un taglio nei dati e' sempre un errore (%s)", async (_n, get) => {
    const file = get();
    const buf = await readFile(file);
    const toc = await readDumpToc(file);
    const big = tableDataEntries(toc).find((t) => t.table === "big")!;
    const start = big.entry.offset!;
    const next = toc.entries
      .map((e) => e.offset)
      .filter((o): o is number => o !== null && o > start)
      .reduce((m, o) => Math.min(m, o), buf.length);
    const cutFile = join(dir, "cutdata.backup");
    for (const frac of [0, 0.02, 0.1, 0.3, 0.5, 0.7, 0.9, 0.999]) {
      const at = start + 1 + Math.floor(frac * (next - start - 2));
      await writeFile(cutFile, buf.subarray(0, at));
      await expect(
        streamTableData(cutFile, toc, big.entry, { maxBytes: 1e9 }).toArray(),
        `taglio a ${frac}`,
      ).rejects.toMatchObject({ importCode: "corrupt" });
    }
  });

  it("rifiuta la firma sbagliata", async () => {
    const f = join(dir, "magic.backup");
    const buf = Buffer.from(await readFile(dumpGz));
    buf.write("XXXXX", 0, "latin1");
    await writeFile(f, buf);
    await expect(readDumpToc(f)).rejects.toMatchObject({ importCode: "not-an-archive" });
  });

  it("rifiuta una stringa del TOC lunga 2^31", async () => {
    const f = join(dir, "len.backup");
    const buf = Buffer.from(await readFile(dumpGz));
    const intSize = buf[8];
    // firma 5, versione 3, intSize, offSize, formato, compressione (1.15), data 7 interi, poi la prima stringa
    let p = 5 + 3 + 3 + (buf[6] >= 15 ? 1 : 0) + 7 * (1 + intSize);
    p += 1; // segno della lunghezza
    buf.writeUInt32LE(0x80000000, p);
    await writeFile(f, buf);
    await expect(readDumpToc(f)).rejects.toMatchObject({ importCode: "corrupt" });
  });

  it("un copyStmt ostile viene rifiutato come dato, mai eseguito", async () => {
    const f = join(dir, "evil.backup");
    const buf = Buffer.from(await readFile(dumpGz));
    const good = Buffer.from("COPY public.texts (id, t, n) FROM stdin;\n");
    const evil = Buffer.from("COPY public.texts (id, t, n) FROM stdin; DROP TABLE x;");
    const at = buf.indexOf(good);
    expect(at).toBeGreaterThan(0);
    const intSize = buf[8];
    const patched = Buffer.concat([buf.subarray(0, at), evil, buf.subarray(at + good.length)]);
    patched.writeUIntLE(evil.length, at - intSize, Math.min(intSize, 6));
    await writeFile(f, patched);
    const toc = await readDumpToc(f);
    expect(() => tableDataEntries(toc)).toThrowError(/Dump non valido/);
  });

  it("ferma una bomba di decompressione", async () => {
    const f = join(dir, "bomb.backup");
    await dumpOf(bombName, f);
    expect((await stat(f)).size).toBeLessThan(5 * 1024 * 1024);
    const toc = await readDumpToc(f);
    const big = tableDataEntries(toc).find((t) => t.table === "big")!;
    await expect(streamTableData(f, toc, big.entry, { maxBytes: 1024 * 1024 }).toArray()).rejects.toMatchObject({
      importCode: "archive-too-large",
    });
  }, 120_000);
});
