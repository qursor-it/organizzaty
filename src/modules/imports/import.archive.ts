import { createWriteStream } from "node:fs";
import { mkdir, open, rm, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import yauzl from "yauzl";
import type { StorageProvider } from "@/lib/storage/types";
import { IMPORT_ERROR_MESSAGES } from "./import.schema";
import { importMaxBytes } from "./import.limits";
import { ImportError, type ImportErrorCode } from "./import.types";

/** Voci massime accettate in uno zip. */
export const MAX_ENTRIES = 200_000;
const MAX_MANIFEST_BYTES = 64 * 1024;
/** Spazio libero richiesto: archivio, dump estratto e margine. */
const SPACE_FACTOR = 2.2;

export type ArchiveFileEntry = { name: string; size: number };

function fail(code: ImportErrorCode): never {
  throw new ImportError(code, IMPORT_ERROR_MESSAGES[code]);
}


/** Cartella radice dei lavori di importazione: `HUB_IMPORT_TMP_DIR`, altrimenti `<tmp>/hub-import`. */
export function importTmpRoot(): string {
  return process.env.HUB_IMPORT_TMP_DIR || join(tmpdir(), "hub-import");
}

/**
 * Scarica l'archivio su disco in `tmpDir` (la cartella del lavoro) dopo aver
 * controllato lo spazio libero. Ritorna il percorso del file. Se lo scarico
 * fallisce il file parziale si cancella.
 */
export async function downloadArchive(
  provider: Pick<StorageProvider, "getStream">,
  key: string,
  tmpDir: string,
  expectedSize: number,
): Promise<string> {
  await mkdir(tmpDir, { recursive: true });
  const stats = await statfs(tmpDir);
  if (stats.bavail * stats.bsize < SPACE_FACTOR * expectedSize) fail("not-enough-space");
  const target = join(tmpDir, "archive.zip");
  try {
    const source = await provider.getStream(key);
    await pipeline(source, createWriteStream(target, { flags: "wx" }));
    const handle = await open(target, "r");
    const { size } = await handle.stat().finally(() => handle.close());
    if (size !== expectedSize) fail("size-mismatch");
  } catch (error) {
    await rm(target, { force: true });
    throw error;
  }
  return target;
}

/** Stesse regole di `LocalFileStorageProvider.resolve` per una chiave relativa. */
function isSafeKey(key: string): boolean {
  if (key.length === 0 || /[\\:\0]/.test(key)) return false;
  return key.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

function openZip(path: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true, autoClose: false, decodeStrings: false }, (error, zip) => (error || !zip ? reject(error) : resolve(zip)));
  });
}

function openEntry(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => (error || !stream ? reject(error) : resolve(stream)));
  });
}

async function hasZipSignature(path: string): Promise<boolean> {
  const handle = await open(path, "r");
  try {
    const buf = Buffer.alloc(4);
    const { bytesRead } = await handle.read(buf, 0, 4, 0);
    return bytesRead === 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 3 || buf[2] === 5) && (buf[3] === 4 || buf[3] === 6);
  } finally {
    await handle.close();
  }
}

async function readManifest(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<unknown> {
  const stream = await openEntry(zip, entry);
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    total += (chunk as Buffer).length;
    if (total > MAX_MANIFEST_BYTES) {
      stream.destroy();
      fail("not-an-archive");
    }
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return fail("not-an-archive");
  }
}

/**
 * Apre lo zip (non fidato), controlla i limiti, legge il manifest ed estrae
 * `dump.backup` accanto all'archivio. Nulla viene scritto fuori da quella
 * cartella: il nome del dump e' fisso e le voci di `files/` non si estraggono.
 * Se fallisce, il dump parziale si cancella.
 */
export async function openArchive(
  path: string,
): Promise<{ manifest: unknown; dumpPath: string; fileEntries: ArchiveFileEntry[] }> {
  if (!(await hasZipSignature(path))) fail("not-an-archive");
  let zip: yauzl.ZipFile;
  try {
    zip = await openZip(path);
  } catch {
    return fail("corrupt");
  }
  const dumpPath = join(dirname(path), "dump.backup");
  try {
    if (zip.entryCount > MAX_ENTRIES) fail("corrupt");
    const limit = importMaxBytes();
    const names = new Set<string>();
    const fileEntries: ArchiveFileEntry[] = [];
    let manifestEntry: yauzl.Entry | null = null;
    let dumpEntry: yauzl.Entry | null = null;
    let declared = 0;

    await new Promise<void>((resolve, reject) => {
      zip.on("error", reject);
      zip.on("end", resolve);
      zip.on("entry", (entry: yauzl.Entry) => {
        try {
          // Con decodeStrings: false il nome arriva grezzo (yauzl altrimenti trasforma la barra inversa).
          const fileName = (entry.fileName as unknown as Buffer).toString("utf8");
          const isDir = fileName.endsWith("/");
          const name = isDir ? fileName.slice(0, -1) : fileName;
          if (!isSafeKey(name)) fail("corrupt");
          if (names.has(fileName)) fail("corrupt");
          names.add(fileName);
          if (!isDir) {
            // Solo voci Stored, come le scrive il desktop: niente zip bomba.
            if (entry.compressionMethod !== 0 || entry.isEncrypted()) fail("corrupt");
            declared += entry.uncompressedSize;
            if (declared > limit) fail("archive-too-large");
            if (fileName === "manifest.json") manifestEntry = entry;
            else if (fileName === "dump.backup") dumpEntry = entry;
            else if (fileName.startsWith("files/")) fileEntries.push({ name: fileName.slice(6), size: entry.uncompressedSize });
          }
          zip.readEntry();
        } catch (error) {
          reject(error);
        }
      });
      zip.readEntry();
    });

    if (!manifestEntry || !dumpEntry) fail("not-an-archive");
    const manifest = await readManifest(zip, manifestEntry);
    await pipeline(await openEntry(zip, dumpEntry), createWriteStream(dumpPath, { flags: "w" }));
    return { manifest, dumpPath, fileEntries };
  } catch (error) {
    await rm(dumpPath, { force: true });
    if (error instanceof ImportError) throw error;
    return fail("corrupt");
  } finally {
    zip.close();
  }
}
