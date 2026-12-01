import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NotFoundError, StorageUnavailableError } from "@/lib/errors";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import type { StorageProvider } from "@/lib/storage/types";
import { readZip, readZipText } from "@/tests/helpers/zip";
import { rewriteKey, writeArchiveZip, type FileRef } from "./export.files";
import { buildManifest } from "./export.manifest";

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const ref = (key: string): FileRef => ({ key, source: { table: "Attachment", column: "storageKey" } });
const A = "cmorgaaaaaaaaaaaaaaaaaaaa";
const B = "cmorgbaaaaaaaaaaaaaaaaaaa";
const manifest = buildManifest({
  appVersion: "0.1.0",
  lastMigration: "20260101000000_x",
  collation: { collate: "C", ctype: "en-US" },
  createdAt: new Date("2026-10-05T10:00:00Z"),
});

describe("rewriteKey", () => {
  it("riscrive solo il prefisso dell'azienda esportata", () => {
    expect(rewriteKey("org/abc/files/x.pdf", "abc")).toBe("org/default-organization/files/x.pdf");
    expect(rewriteKey("quotes/q1/versions/1/doc.pdf", "abc")).toBe("quotes/q1/versions/1/doc.pdf");
    expect(rewriteKey("org/abcd/files/x.pdf", "abc")).toBe("org/abcd/files/x.pdf");
    expect(rewriteKey("files/org/abc/x.pdf", "abc")).toBe("files/org/abc/x.pdf");
  });

  it("segue la riscrittura delle righe: l'esportatore cuid cambia anche dentro la chiave", () => {
    const orgId = "cmorgbaaaaaaaaaaaaaaaaaaa";
    const userId = "cmusryaaaaaaaaaaaaaaaaaaa";
    const owner = { oldId: userId, newId: "local-owner" };
    expect(rewriteKey(`org/${orgId}/users/${userId}/signature-1.png`, orgId, owner)).toBe(
      "org/default-organization/users/local-owner/signature-1.png",
    );
    // Azienda di Qursor: il prefisso resta, l'esportatore cuid cambia comunque.
    expect(rewriteKey(`org/default-organization/users/${userId}/signature-1.png`, "default-organization", owner)).toBe(
      "org/default-organization/users/local-owner/signature-1.png",
    );
    // Un esportatore "a parola" non cambia le chiavi (la riscrittura strutturata non le tocca).
    expect(rewriteKey("org/abc/users/mario/s.png", "abc", { oldId: "mario", newId: "local-owner" })).toBe(
      "org/default-organization/users/mario/s.png",
    );
    expect(rewriteKey("users/local-owner/s.png", "default-organization", { oldId: "local-owner", newId: "local-owner" })).toBe(
      "users/local-owner/s.png",
    );
  });
});

let tmp = "";
let storage: LocalFileStorageProvider;
let dump = "";
let n = 0;
const target = () => path.join(tmp, `out-${++n}.zip`);

beforeAll(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "qb-files-"));
  dump = path.join(tmp, "dump.partial");
  await writeFile(dump, "PGDMP finto");
});
beforeEach(async () => {
  await rm(path.join(tmp, "store"), { recursive: true, force: true });
  storage = new LocalFileStorageProvider(path.join(tmp, "store"));
});
afterAll(() => rm(tmp, { recursive: true, force: true }));

const put = (key: string, content: string) => storage.put(key, Buffer.from(content));
const run = async (refs: FileRef[], extra: Partial<Parameters<typeof writeArchiveZip>[0]> = {}) => {
  const out = target();
  const result = await writeArchiveZip({ target: out, manifest, dumpPath: dump, refs, storage, oldOrgId: B, ...extra });
  return { result, out, entries: await readZip(out) };
};
const leftovers = async (out: string) => (await readdir(tmp)).filter((f) => f.startsWith(path.basename(out)));

describe("writeArchiveZip", () => {
  it("scrive manifest, dump e file con i percorsi riscritti, voci Stored e byte originali", async () => {
    await put(`org/${B}/files/x.pdf`, "nuovo-B");
    await put(`org/${A}/files/x.pdf`, "SEGRETO-DI-A");
    await put("quotes/q1/versions/1/doc.pdf", "vecchio-B");
    await put("clients/c1/y.png", "png");

    const { result, entries, out } = await run([
      ref(`org/${B}/files/x.pdf`),
      ref("quotes/q1/versions/1/doc.pdf"),
      ref("clients/c1/y.png"),
    ]);

    expect(entries.map((e) => e.name)).toEqual([
      "manifest.json",
      "dump.backup",
      "files/",
      "files/clients/",
      "files/clients/c1/",
      "files/clients/c1/y.png",
      "files/org/",
      "files/org/default-organization/",
      "files/org/default-organization/files/",
      "files/org/default-organization/files/x.pdf",
      "files/quotes/",
      "files/quotes/q1/",
      "files/quotes/q1/versions/",
      "files/quotes/q1/versions/1/",
      "files/quotes/q1/versions/1/doc.pdf",
    ]);
    expect(entries.every((e) => e.method === 0)).toBe(true);
    const byName = Object.fromEntries(entries.map((e) => [e.name, e]));
    expect(byName["files/org/default-organization/files/x.pdf"].sha256).toBe(sha("nuovo-B"));
    expect(byName["files/quotes/q1/versions/1/doc.pdf"].sha256).toBe(sha("vecchio-B"));
    expect(byName["dump.backup"].sha256).toBe(sha("PGDMP finto"));
    expect(entries.some((e) => e.sha256 === sha("SEGRETO-DI-A"))).toBe(false);
    expect(result).toEqual({ files: 3, bytes: 7 + 9 + 3, missing: [], invalid: [] });
    expect(JSON.parse(await readZipText(out, "manifest.json"))).toEqual(JSON.parse(JSON.stringify(manifest)));
  });

  it("senza file `files/` c'e' lo stesso, e non resta nessun .part", async () => {
    const { entries, out } = await run([]);
    expect(entries.map((e) => e.name)).toEqual(["manifest.json", "dump.backup", "files/"]);
    expect(await leftovers(out)).toEqual([path.basename(out)]);
  });

  it("un file mancante finisce in `missing` e l'esportazione riesce", async () => {
    await put(`org/${B}/files/c.pdf`, "c");
    const { result, entries } = await run([ref(`org/${B}/files/manca.pdf`), ref(`org/${B}/files/c.pdf`)]);
    expect(result.missing).toEqual([`org/${B}/files/manca.pdf`]);
    expect(result.files).toBe(1);
    const names = entries.map((e) => e.name);
    expect(names).toContain("files/org/default-organization/files/c.pdf");
    expect(names).not.toContain("files/org/default-organization/files/manca.pdf");
  });

  it("chiavi di un'altra azienda o non valide per il desktop: in `invalid`, fuori dallo zip", async () => {
    await put(`org/${A}/files/a.pdf`, "di-A");
    await put("buona.txt", "ok");
    const bad = ["a\\b.txt", "c:d.txt", "x/../y.txt", "x//y.txt", "/assoluta.txt", ""];
    const { result, entries } = await run([ref(`org/${A}/files/a.pdf`), ...bad.map(ref), ref("buona.txt")]);
    expect([...result.invalid].sort()).toEqual([`org/${A}/files/a.pdf`, ...bad].sort());
    expect(result.files).toBe(1);
    expect(entries.map((e) => e.name)).toEqual(["manifest.json", "dump.backup", "files/", "files/buona.txt"]);
  });

  it("le chiavi doppie entrano una volta sola", async () => {
    await put(`org/${B}/files/d.pdf`, "d");
    const { result } = await run([ref(`org/${B}/files/d.pdf`), ref(`org/${B}/files/d.pdf`)]);
    expect(result.files).toBe(1);
  });

  it("l'ordine e' quello di nome anche se la prima lettura e' la piu' lenta", async () => {
    const keys = ["z.txt", "a/b.txt", "a.txt", "m/n/o.txt", "m.txt"];
    for (const k of keys) await put(k, k);
    const slow = Object.assign(Object.create(storage), {
      getStream: async (key: string) => {
        if (key === "a/b.txt") await new Promise((r) => setTimeout(r, 80));
        return storage.getStream(key);
      },
    }) as StorageProvider;
    const { entries } = await run(keys.map(ref), { storage: slow, concurrency: 4 });
    expect(entries.map((e) => e.name).slice(3)).toEqual([
      "files/a/",
      "files/a/b.txt",
      "files/a.txt",
      "files/m/",
      "files/m/n/",
      "files/m/n/o.txt",
      "files/m.txt",
      "files/z.txt",
    ]);
  });

  it("un errore diverso da NotFoundError ferma tutto e non lascia ne' zip ne' .part", async () => {
    await put("ok.txt", "ok");
    const failing = Object.assign(Object.create(storage), {
      getStream: async (key: string) => {
        if (key === "rotta.txt") throw new StorageUnavailableError();
        return storage.getStream(key);
      },
    }) as StorageProvider;
    const out = target();
    await expect(
      writeArchiveZip({ target: out, manifest, dumpPath: dump, refs: [ref("ok.txt"), ref("rotta.txt")], storage: failing, oldOrgId: B }),
    ).rejects.toBeInstanceOf(StorageUnavailableError);
    expect(await leftovers(out)).toEqual([]);
  });

  it("un flusso che si rompe a meta' ferma l'esportazione", async () => {
    const broken = Object.assign(Object.create(storage), {
      getStream: async () =>
        new Readable({
          read() {
            this.push(Buffer.from("inizio"));
            this.destroy(new Error("connessione caduta"));
          },
        }),
    }) as StorageProvider;
    const out = target();
    await expect(
      writeArchiveZip({ target: out, manifest, dumpPath: dump, refs: [ref("x.txt")], storage: broken, oldOrgId: B }),
    ).rejects.toThrow(/connessione caduta/);
    expect(await leftovers(out)).toEqual([]);
  });

  it("un dump che non c'e' fallisce senza lasciare residui", async () => {
    const out = target();
    await expect(
      writeArchiveZip({ target: out, manifest, dumpPath: path.join(tmp, "manca"), refs: [], storage, oldOrgId: B }),
    ).rejects.toThrow();
    expect(await leftovers(out)).toEqual([]);
  });

  it("tiene pochi flussi aperti e non legge mai un file intero con get()", async () => {
    const keys = Array.from({ length: 12 }, (_, i) => `k/${String(i).padStart(2, "0")}.bin`);
    let open = 0;
    let peak = 0;
    const counting = Object.assign(Object.create(storage), {
      get: () => {
        throw new Error("get() legge il file intero: l'esportazione deve usare getStream");
      },
      getStream: async (key: string) => {
        open++;
        peak = Math.max(peak, open);
        const body = Readable.from([Buffer.from(key)]);
        body.on("close", () => open--);
        return body;
      },
    }) as StorageProvider;
    const { result } = await run(keys.map(ref), { storage: counting, concurrency: 3 });
    expect(result.files).toBe(12);
    expect(peak).toBeLessThanOrEqual(4);
  });

  // 8 MB scritti, zippati e riletti: sotto il carico della suite intera supera i 5 s di default.
  it("un file grande attraversa lo zip con i byte giusti", async () => {
    const big = Buffer.alloc(8 * 1024 * 1024, 7);
    await storage.put("grande.bin", big);
    const { entries } = await run([ref("grande.bin")]);
    const e = entries.find((x) => x.name === "files/grande.bin")!;
    expect(e.size).toBe(big.length);
    expect(e.sha256).toBe(sha(big));
  }, 30_000);

  it("la data delle voci e' quella data, in UTC, qualunque sia il fuso", async () => {
    const { entries } = await run([], { modified: new Date("2026-10-05T23:30:10Z") });
    const m = entries[0].mtime;
    expect([m.getFullYear(), m.getMonth() + 1, m.getDate(), m.getHours(), m.getMinutes()]).toEqual([2026, 10, 5, 23, 30]);
  });

  it("il dump oltre la soglia e' zip64 e si rilegge", async () => {
    const { entries } = await run([], { zip64Threshold: 1 });
    expect(entries.find((e) => e.name === "dump.backup")!.sha256).toBe(sha("PGDMP finto"));
  });

  it("i temporanei dello storage non entrano nello zip", async () => {
    await put("t.txt", "t");
    await mkdir(path.join(tmp, "store", "q"), { recursive: true });
    await writeFile(path.join(tmp, "store", "q", ".v.pdf.1234.tmp"), "a meta");
    const { entries } = await run([ref("t.txt")]);
    expect(entries.some((e) => e.name.endsWith(".tmp"))).toBe(false);
  });
});

describe("LocalFileStorageProvider, flussi", () => {
  it("getStream di una chiave che non c'e' e' NotFoundError subito", async () => {
    await expect(storage.getStream("manca.txt")).rejects.toBeInstanceOf(NotFoundError);
  });
});
