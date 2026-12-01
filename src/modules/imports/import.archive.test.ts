import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { crc32 } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { downloadArchive, openArchive } from "./import.archive";

type RawEntry = { name: string; data: Buffer; method?: 0 | 8; declaredSize?: number };

/** Zip scritto a mano (voci Stored di default) per poter usare nomi che yazl rifiuta. */
function rawZip(entries: RawEntry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const method = e.method ?? 0;
    const crc = crc32(e.data);
    const uncompressed = e.declaredSize ?? e.data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(e.data.length, 18);
    local.writeUInt32LE(uncompressed, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, e.data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(method, 10);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(e.data.length, 20);
    c.writeUInt32LE(uncompressed, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + e.data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

const MANIFEST = Buffer.from(JSON.stringify({ format: 1 }));
const DUMP = Buffer.from("PGDMP-finto");
const valid = (): RawEntry[] => [
  { name: "manifest.json", data: MANIFEST },
  { name: "dump.backup", data: DUMP },
  { name: "files/a/b.txt", data: Buffer.from("ciao") },
];

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "import-archive-"));
});
afterEach(async () => {
  delete process.env.HUB_IMPORT_MAX_BYTES;
  await rm(dir, { recursive: true, force: true });
});

async function open(entries: RawEntry[] | Buffer) {
  const path = join(dir, "archive.zip");
  await writeFile(path, Buffer.isBuffer(entries) ? entries : rawZip(entries));
  return openArchive(path);
}

describe("openArchive", () => {
  it("legge un archivio valido ed estrae il dump", async () => {
    const r = await open(valid());
    expect(r.manifest).toEqual({ format: 1 });
    expect(r.fileEntries).toEqual([{ name: "a/b.txt", size: 4 }]);
    expect(await readdir(dir)).toContain("dump.backup");
  });

  it.each(["files/../x", `files${String.fromCharCode(92)}x`,"files/c:x", "/etc/x", "files//x"])("rifiuta la voce %s senza scrivere nulla", async (name) => {
    await expect(open([...valid(), { name, data: Buffer.from("x") }])).rejects.toMatchObject({ importCode: "corrupt" });
    expect(await readdir(dir)).toEqual(["archive.zip"]);
  });

  it("senza manifest.json o senza dump.backup: not-an-archive", async () => {
    await expect(open(valid().slice(1))).rejects.toMatchObject({ importCode: "not-an-archive" });
    await expect(open([valid()[0]])).rejects.toMatchObject({ importCode: "not-an-archive" });
  });

  it("voci doppie: corrupt", async () => {
    await expect(open([...valid(), valid()[2]])).rejects.toMatchObject({ importCode: "corrupt" });
  });

  it("voce compressa: corrupt, prima di scrivere", async () => {
    const entries = valid();
    entries[2] = { name: "files/bomba", data: Buffer.alloc(10), method: 8, declaredSize: 3 * 1024 ** 3 };
    await expect(open(entries)).rejects.toMatchObject({ importCode: "corrupt" });
    expect(await readdir(dir)).toEqual(["archive.zip"]);
  });

  it("somma dichiarata oltre il tetto: archive-too-large", async () => {
    process.env.HUB_IMPORT_MAX_BYTES = "10";
    await expect(open(valid())).rejects.toMatchObject({ importCode: "archive-too-large" });
  });

  it("zip troncato: corrupt; file qualunque: not-an-archive", async () => {
    const zip = rawZip(valid());
    await expect(open(zip.subarray(0, zip.length - 30))).rejects.toMatchObject({ importCode: "corrupt" });
    await expect(open(Buffer.from("non e' uno zip"))).rejects.toMatchObject({ importCode: "not-an-archive" });
  });
});

describe("downloadArchive", () => {
  const provider = (data: Buffer) => ({ getStream: async () => Readable.from([data]) });

  it("scarica su disco e controlla la dimensione", async () => {
    const data = Buffer.from("abcdef");
    const path = await downloadArchive(provider(data), "k", dir, data.length);
    expect(path).toBe(join(dir, "archive.zip"));
    await expect(downloadArchive(provider(data), "k", join(dir, "2"), 99)).rejects.toMatchObject({ importCode: "size-mismatch" });
    expect(await readdir(join(dir, "2"))).toEqual([]);
  });

  it("spazio insufficiente: not-enough-space", async () => {
    await expect(downloadArchive(provider(Buffer.alloc(1)), "k", dir, 1024 ** 5)).rejects.toMatchObject({ importCode: "not-enough-space" });
  });
});
