import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import {
  cleanExportFixtures,
  seedExportFixtures,
  seedPrivacyFixtures,
  type PrivacyFixtures,
  type SeedResult,
} from "@/tests/integration/export-seed";
import { readZip } from "@/tests/helpers/zip";
import { clearForeignSignatures, collectFileRefs, rewriteKey, writeArchiveZip, type FileRef } from "./export.files";
import { ARCHIVE_ORGANIZATION_ID } from "./export.dump";
import { buildManifest, ARCHIVE_OWNER_ID } from "./export.manifest";
import { copyOrganizationWithPrivacy } from "./export.privacy";
import { applyArchiveRules, findResidue, rewriteIds } from "./export.rewrite";
import { createScratchDatabase, type ScratchDatabase } from "./export.scratch";
import { planTables, type TablePlan } from "./export.tables";

/**
 * Raccolta dei file e zip, con la catena vera dell'esportazione su un
 * database temporaneo e uno storage su cartella temporanea (mai S3). Servono
 * `DATABASE_URL`, `DATABASE_URL_EXPORT`: se mancano il test FALLISCE.
 */
const env = (name: string) => {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} mancante: il test dei file non si salta in silenzio`);
  return v;
};
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
let plan: TablePlan[] = [];
let seed: SeedResult;
let fx: PrivacyFixtures;
let tmp = "";
let storage: LocalFileStorageProvider;
const scratches: ScratchDatabase[] = [];
const clients: pg.Client[] = [];

let A = "";
let B = "";
/** Contenuto di ogni file scritto nello storage: chiave originale -> testo. */
const content = new Map<string, string>();

async function write(key: string, text: string) {
  content.set(key, text);
  await storage.put(key, Buffer.from(text));
}

async function newScratch(name: string): Promise<pg.Client> {
  const s = await createScratchDatabase({ exportUrl: env("DATABASE_URL_EXPORT"), jobId: `fil${name}-${Date.now()}` });
  scratches.push(s);
  const c = new pg.Client({ connectionString: s.url });
  await c.connect();
  clients.push(c);
  return c;
}

/** Copia con privacy di B nel temporaneo, come fa il job. */
async function copyB(name: string): Promise<pg.Client> {
  const appUrl = process.env.DATABASE_URL_APP?.trim() || env("DATABASE_URL");
  const c = await newScratch(name);
  const scratch = scratches[scratches.length - 1];
  await copyOrganizationWithPrivacy({ appUrl, scratch, organizationId: B, plan, exporterId: fx.O });
  return c;
}

const OWNER = { get oldId() { return fx.O; }, newId: ARCHIVE_OWNER_ID };
const keysOf = (refs: FileRef[]) => refs.map((r) => r.key).sort();

beforeAll(async () => {
  env("DATABASE_URL_EXPORT");
  tmp = await mkdtemp(path.join(tmpdir(), "qb-files-int-"));
  storage = new LocalFileStorageProvider(path.join(tmp, "store"));
  await owner.connect();
  plan = await planTables(owner);
  seed = await seedExportFixtures(owner, plan);
  fx = await seedPrivacyFixtures(owner, seed);
  A = seed.orgA;
  B = seed.orgB;
  const prefix = seed.prefix;
  const row = (table: string, org: "a" | "b") => `${prefix}-${table}-${org}`;
  const set = (sql: string, params: unknown[]) => owner.query(sql, params);

  // Azienda A: chiavi nuove e con lo stesso nome di file di B.
  await set(`UPDATE "Attachment" SET "storageKey" = $2 WHERE id = $1`, [row("Attachment", "a"), `org/${A}/files/x.pdf`]);
  await set(`UPDATE "QuotePdf" SET "storageKey" = $2 WHERE id = $1`, [row("QuotePdf", "a"), `quotes/qa/versions/1/doc.pdf`]);
  await set(`UPDATE "OrganizationSettings" SET "brandLogoStorageKey" = $2 WHERE "organizationId" = $1`, [A, `org/${A}/brand/logo.png`]);
  // Azienda B: una chiave nuova, una vecchia senza prefisso, un PDF vecchio, il logo.
  await set(`UPDATE "Attachment" SET "storageKey" = $2 WHERE id = $1`, [row("Attachment", "b"), `org/${B}/files/x.pdf`]);
  await set(`UPDATE "Attachment" SET "storageKey" = $2 WHERE id = $1`, [fx.ids.attFileRoot, `files/vecchio.pdf`]);
  await set(`UPDATE "QuotePdf" SET "storageKey" = $2 WHERE id = $1`, [row("QuotePdf", "b"), `quotes/q1/versions/1/doc.pdf`]);
  await set(`UPDATE "OrganizationSettings" SET "brandLogoStorageKey" = $2 WHERE "organizationId" = $1`, [B, `org/${B}/brand/logo.png`]);
  await set(
    `INSERT INTO "UserProfile" (id, "userId", "updatedAt", "signatureStorageKey") VALUES ($1, $2, now(), $3)`,
    [`${prefix}-prof-O`, fx.O, `org/${B}/users/${fx.O}/signature-1.png`],
  );
  await set(`UPDATE "QuoteVersion" SET snapshot = $2::jsonb, "assetManifest" = $3::jsonb WHERE id = $1`, [
    row("QuoteVersion", "b"),
    JSON.stringify({
      assets: { clientLogoKey: "clients/c1/y.png", brandLogoKey: `org/${B}/brand/logo.png`, issuerSignatureKey: `org/${B}/users/${fx.O}/signature-1.png` },
    }),
    JSON.stringify({
      // Forma reale (`buildManifest`): per ruolo, con la chiave della copia dentro.
      logo: { key: `org/${B}/quotes/q1/versions/2/logo.png`, mimeType: "image/png", size: 1, copied: true },
      asset: { key: "quotes/q1/versions/1/asset.png", mimeType: "image/png", size: 1, copied: true },
      manca: { key: `org/${B}/quotes/q1/versions/2/manca.png`, mimeType: "image/png", size: 1, copied: true },
      strana: { key: "a\\b.png", mimeType: "image/png", size: 1, copied: true },
      altra: { key: `org/${A}/files/x.pdf`, mimeType: "application/pdf", size: 1, copied: true },
      brandLogoExternalUrl: "https://esempio.test/logo.png",
    }),
  ]);

  // I byte: ogni file ha un contenuto suo, e quelli di A riconoscibili.
  for (const k of [
    `org/${A}/files/x.pdf`,
    "quotes/qa/versions/1/doc.pdf",
    `org/${A}/brand/logo.png`,
    `org/${B}/files/x.pdf`,
    "files/vecchio.pdf",
    "quotes/q1/versions/1/doc.pdf",
    `org/${B}/brand/logo.png`,
    `org/${B}/users/${fx.O}/signature-1.png`,
    "clients/c1/y.png",
    `org/${B}/quotes/q1/versions/2/logo.png`,
    "quotes/q1/versions/1/asset.png",
    // File di righe private di un altro membro di B: non devono finire nello zip.
    fx.keyNoteM1,
    fx.keyFileM1,
    "k/firma-m1", // la firma di M1, un altro membro
  ]) {
    await write(k, `${k.includes(A) || k.includes("qa/") ? "SEGRETO-A" : "B"}:${k}`);
  }
}, 300_000);

afterAll(async () => {
  for (const c of clients) await c.end().catch(() => undefined);
  for (const s of scratches) await s.drop().catch(() => undefined);
  await cleanExportFixtures(owner, seed, [...plan].reverse());
  await owner.end();
  await rm(tmp, { recursive: true, force: true });
}, 120_000);

describe("collectFileRefs", () => {
  it("raccoglie le chiavi di B, comprese quelle vecchie, di snapshot e manifest, senza i file privati degli altri", async () => {
    const c = await copyB("collect");

    const refs = await collectFileRefs(c, fx.O);

    expect(keysOf(refs)).toEqual(
      [
        `org/${B}/files/x.pdf`,
        "files/vecchio.pdf",
        "quotes/q1/versions/1/doc.pdf",
        `org/${B}/brand/logo.png`,
        `org/${B}/users/${fx.O}/signature-1.png`,
        "clients/c1/y.png",
        `org/${B}/quotes/q1/versions/2/logo.png`,
        "quotes/q1/versions/1/asset.png",
        `org/${B}/quotes/q1/versions/2/manca.png`,
        "a\\b.png",
        `org/${A}/files/x.pdf`, // referenziata dal manifest di B: la scartera' lo zip
      ].sort(),
    );
    // Privacy: l'allegato della nota privata di M1 e quello della sua cartella privata non sono nel temporaneo.
    expect(keysOf(refs)).not.toContain(fx.keyNoteM1);
    expect(keysOf(refs)).not.toContain(fx.keyFileM1);
    // La firma di un altro membro: la riga si azzera solo con applyArchiveRules, il file non deve entrare.
    expect(keysOf(refs)).not.toContain("k/firma-m1");
    // Niente doppioni, e ogni chiave dice da dove viene.
    expect(new Set(keysOf(refs)).size).toBe(refs.length);
    expect(refs.find((r) => r.key === "clients/c1/y.png")!.source).toEqual({ table: "QuoteVersion", column: "snapshot.assets.clientLogoKey" });
    expect(refs.find((r) => r.key === "files/vecchio.pdf")!.source).toEqual({ table: "Attachment", column: "storageKey" });
  }, 180_000);

  it("una firma sotto un'altra azienda non si raccoglie e si azzera", async () => {
    const c = await copyB("firma");
    await c.query(`UPDATE "UserProfile" SET "signatureStorageKey" = $1, "signatureMimeType" = 'image/png', "signatureUrl" = '/x' WHERE "userId" = $2`, [
      `org/${A}/signatures/o.png`,
      fx.O,
    ]);

    expect(keysOf(await collectFileRefs(c, fx.O))).not.toContain(`org/${A}/signatures/o.png`);
    expect(await clearForeignSignatures(c, B)).toBe(1);

    const { rows } = await c.query(`SELECT "signatureStorageKey" AS k, "signatureMimeType" AS m, "signatureUrl" AS u FROM "UserProfile" WHERE "userId" = $1`, [fx.O]);
    expect(rows[0]).toEqual({ k: null, m: null, u: null });
    // Una firma dell'azienda esportata, o senza prefisso, resta.
    await c.query(`UPDATE "UserProfile" SET "signatureStorageKey" = $1 WHERE "userId" = $2`, ["firme/vecchia.png", fx.O]);
    expect(await clearForeignSignatures(c, B)).toBe(0);
    expect(keysOf(await collectFileRefs(c, fx.O))).toContain("firme/vecchia.png");
  }, 180_000);
});

describe("l'archivio di B", () => {
  it("rewriteKey da' le stesse chiavi che rewriteIds scrive nelle righe, e lo zip ha solo i file di B", async () => {
    const c = await copyB("zip");
    const refs = await collectFileRefs(c, fx.O); // chiavi ancora originali
    await rewriteIds(c, {
      oldOrganizationId: B,
      newOrganizationId: ARCHIVE_ORGANIZATION_ID,
      oldOwnerId: fx.O,
      newOwnerId: ARCHIVE_OWNER_ID,
    });
    await applyArchiveRules(c, ARCHIVE_OWNER_ID);
    expect(await findResidue(c, [{ id: B, mode: "structured" }])).toEqual([]);

    // Le chiavi nelle righe dopo la riscrittura == rewriteKey delle chiavi di prima.
    const after = await collectFileRefs(c, fx.O);
    expect(keysOf(after)).toEqual(refs.map((r) => rewriteKey(r.key, B, OWNER)).sort());

    const dumpPath = path.join(tmp, "dump.partial");
    await writeFile(dumpPath, "PGDMP finto");
    const target = path.join(tmp, "archivio-b.zip");
    const manifest = buildManifest({
      appVersion: "0.1.0",
      lastMigration: "20260101000000_x",
      collation: { collate: "C", ctype: "en-US" },
      createdAt: new Date(),
    });
    const result = await writeArchiveZip({ target, manifest, dumpPath, refs, storage, oldOrgId: B, owner: OWNER });

    const entries = await readZip(target);
    const names = entries.map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(["dump.backup", "files/", "manifest.json"]));
    expect(names.slice(0, 3)).toEqual(["manifest.json", "dump.backup", "files/"]);
    const inZip = names.filter((n) => n.startsWith("files/") && !n.endsWith("/")).map((n) => n.slice("files/".length)).sort();
    // Percorsi nello zip == chiavi nelle righe dopo rewriteIds (meno quelle escluse).
    const excluded = ["a\\b.png", `org/${A}/files/x.pdf`, `org/${B}/quotes/q1/versions/2/manca.png`.replace(`org/${B}/`, `org/${ARCHIVE_ORGANIZATION_ID}/`)];
    expect(inZip).toEqual(keysOf(after).filter((k) => !excluded.includes(k)));
    // La firma dell'esportatore (cuid) sta nello zip sotto il suo nuovo id, non sotto il vecchio.
    expect(inZip).toContain(`org/${ARCHIVE_ORGANIZATION_ID}/users/${ARCHIVE_OWNER_ID}/signature-1.png`);
    expect(names.some((n) => n.includes(fx.O))).toBe(false);
    // I byte sono gli originali.
    for (const e of entries.filter((x) => x.name.startsWith("files/") && !x.name.endsWith("/"))) {
      const rewritten = e.name.slice("files/".length);
      const original = [...content.keys()].find((k) => rewriteKey(k, B, OWNER) === rewritten)!;
      expect(e.sha256, rewritten).toBe(sha(content.get(original)!));
      expect(e.method).toBe(0);
    }
    // Nessun file di A, ne' dei privati di M1, ne' temporanei.
    const text = JSON.stringify(entries);
    expect(names.some((n) => n.includes(`org/${A}/`))).toBe(false);
    const bytesOfA = new Set([...content.values()].filter((v) => v.startsWith("SEGRETO-A")).map(sha));
    expect(bytesOfA.size).toBeGreaterThan(0);
    expect(entries.some((e) => bytesOfA.has(e.sha256))).toBe(false);
    expect(names.some((n) => [fx.keyNoteM1, fx.keyFileM1, "k/firma-m1"].some((k) => n.includes(k)))).toBe(false);
    expect(text).not.toContain(".tmp");
    expect(names.some((n) => n.endsWith(".tmp"))).toBe(false);
    expect((await readdir(tmp)).some((f) => f.endsWith(".part"))).toBe(false);
    // Un file mancante: l'esportazione riesce. Esclusa la chiave di A e quella non valida.
    expect(result.missing).toEqual([`org/${B}/quotes/q1/versions/2/manca.png`]);
    expect(result.invalid.sort()).toEqual(["a\\b.png", `org/${A}/files/x.pdf`].sort());
    expect(result.files).toBe(inZip.length);
  }, 240_000);
});
