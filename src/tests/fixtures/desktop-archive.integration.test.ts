import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import yauzl from "yauzl";
import { afterAll, describe, expect, it } from "vitest";
import { runPgTool } from "@/lib/pg-tools";
import { validateArchiveManifest } from "@/modules/exports/export.manifest";
import { buildDesktopArchive } from "./desktop-archive";

type Entry = { name: string; method: number; data: Buffer };

function readZip(path: string): Promise<Entry[]> {
  return new Promise((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(err);
      const out: Entry[] = [];
      zip.on("error", reject).on("end", () => resolve(out));
      zip.on("entry", (e: yauzl.Entry) => {
        if (e.fileName.endsWith("/")) {
          out.push({ name: e.fileName, method: e.compressionMethod, data: Buffer.alloc(0) });
          return zip.readEntry();
        }
        zip.openReadStream(e, (er, s) => {
          if (er) return reject(er);
          const chunks: Buffer[] = [];
          s.on("data", (c: Buffer) => chunks.push(c)).on("end", () => {
            out.push({ name: e.fileName, method: e.compressionMethod, data: Buffer.concat(chunks) });
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

/** `pg_restore --list` del dump scritto in una cartella accanto allo zip. */
async function listDump(zipPath: string): Promise<string> {
  const dump = (await readZip(zipPath)).find((e) => e.name === "dump.backup")!;
  const { writeFile } = await import("node:fs/promises");
  const file = join(dirname(zipPath), "check.backup");
  await writeFile(file, dump.data);
  return (await runPgTool("pg_restore", ["--list", file])).stdout;
}

const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});
async function build(opts: Parameters<typeof buildDesktopArchive>[0] = {}) {
  const r = await buildDesktopArchive(opts);
  dirs.push(dirname(r.zipPath));
  return r;
}

describe("buildDesktopArchive", { timeout: 60_000 }, () => {
  it("produce uno zip con manifest valido, dump leggibile e file attesi, tutto Stored", async () => {
    const r = await build();
    expect(validateArchiveManifest(r.manifest).ok).toBe(true);

    const entries = await readZip(r.zipPath);
    const names = entries.map((e) => e.name);
    expect(names.slice(0, 3)).toEqual(["manifest.json", "dump.backup", "files/"]);
    expect(names.slice(3).sort()).toEqual(Object.keys(r.expected.files).map((k) => `files/${k}`).sort());
    expect(entries.every((e) => e.method === 0)).toBe(true);
    for (const [key, bytes] of Object.entries(r.expected.files)) {
      expect(entries.find((e) => e.name === `files/${key}`)!.data.equals(bytes)).toBe(true);
    }
    const inZip = JSON.parse(entries[0].data.toString("utf8"));
    expect(inZip).toEqual(r.manifest);
    expect(Object.keys(inZip)).toHaveLength(7);

    const list = await listDump(r.zipPath);
    expect(list).toContain("TABLE DATA public Invoice");
    expect(r.expected.tableCounts).toMatchObject({
      Organization: 1, OrganizationSettings: 1, User: 1, UserProfile: 1, Membership: 1,
      Client: 2, Task: 1, Note: 1, Quote: 2, QuoteVersion: 2, QuotePdf: 2, Invoice: 3, Attachment: 2,
    });
  });

  it("ownerIdNull scrive ownerId null e format sovrascrive il formato", async () => {
    const r = await build({ ownerIdNull: true, format: 2 });
    expect(r.manifest.ownerId).toBeNull();
    expect(validateArchiveManifest(r.manifest).ok).toBe(false);
    expect(validateArchiveManifest({ ...r.manifest, format: 1 }).ok).toBe(true);
  });

  it("corruptDump rende il dump illeggibile per pg_restore", async () => {
    const r = await build({ corruptDump: true });
    await expect(listDump(r.zipPath)).rejects.toThrow();
  });

  it("lastMigration ferma lo schema a quella migration", async () => {
    const first = "20261003100000_organizations";
    const r = await build({ lastMigration: first });
    expect(r.manifest.lastMigration).toBe(first);
    // Lo schema vecchio ha comunque i dati nelle tabelle che esistono.
    expect(r.expected.tableCounts).toMatchObject({ Client: 2, Invoice: 3, Attachment: 2 });
  });

  it("usa chiavi reali, con una sola chiave legacy senza prefisso", async () => {
    const r = await build();
    const keys = Object.keys(r.expected.files);
    const legacy = keys.filter((k) => !k.startsWith("org/default-organization/"));
    expect(legacy).toEqual([expect.stringMatching(/^quotes\/quote-2\/versions\/1\//)]);
    expect(keys.some((k) => /^org\/default-organization\/files\/[0-9a-f-]{36}\.txt$/.test(k))).toBe(true);
    expect(keys.some((k) => /^org\/default-organization\/clients\/client-1\/[0-9a-f-]{36}\.txt$/.test(k))).toBe(true);
    expect(keys.some((k) => /\/users\/local-owner\/signature-[0-9a-f-]{36}\.png$/.test(k))).toBe(true);
    expect(keys.some((k) => /\/settings\/brand-logo-[0-9a-f-]{36}\.png$/.test(k))).toBe(true);
  });

  it("extraUsers aggiunge un membro e un utente rimosso", async () => {
    const r = await build({ extraUsers: true });
    expect(r.expected.tableCounts).toMatchObject({ User: 3, Membership: 2 });
  });

  it("emailWithLocalOwner aggiunge l'omonimo e il testo con default-organization", async () => {
    const r = await build({ emailWithLocalOwner: true });
    expect(r.expected.tableCounts.User).toBe(2);
  });

  it("fromCloudExport scrive edizione team e ex membri inattivi", async () => {
    const r = await build({ fromCloudExport: true });
    expect(r.manifest.edition).toBe("team");
    expect(validateArchiveManifest(r.manifest).ok).toBe(true);
    expect(r.expected.tableCounts.User).toBe(4);
  });

  it("hostile mette ogni oggetto ostile nel dump", async () => {
    const r = await build({ hostile: true });
    const list = await listDump(r.zipPath);
    for (const re of [/FUNCTION public hostile_fn/, /TRIGGER public Client hostile_trg/, /POLICY public Client hostile_policy/, /VIEW public hostile_view/]) {
      expect(list).toMatch(re);
    }
    expect(r.expected.tableCounts.Attachment).toBe(4);
  });

  it("zipBomb aggiunge una voce non Stored e duplicateEntry un nome doppio", async () => {
    const r = await build({ zipBomb: true, duplicateEntry: true });
    const entries = await readZip(r.zipPath);
    expect(entries.filter((e) => e.method !== 0).map((e) => e.name)).toEqual(["files/org/default-organization/files/bomb.bin"]);
    const names = entries.map((e) => e.name);
    expect(names.length).not.toBe(new Set(names).size);
  });
});
