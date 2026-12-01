import { Transform } from "node:stream";
import yauzl from "yauzl";
import { organizationKeyPrefix } from "@/lib/storage";
import { assertAllowedPrefix } from "@/lib/storage/prefix";
import type { StorageProvider } from "@/lib/storage/types";
import { invalidateStorageUsed } from "@/modules/subscriptions/subscription.storage";
import { connect } from "@/modules/exports/export.scratch";
import type { PlannedFile } from "./import.files";
import { IMPORT_ERROR_MESSAGES } from "./import.schema";
import { ImportError } from "./import.types";

/**
 * Caricamento dei file dell'archivio sotto il prefisso della nuova azienda (C3, task 8b), PRIMA
 * della transazione di copia. Ogni voce `files/<chiave>` va in flusso a `putStream(chiaveMappata)`.
 * Idempotente: stessa chiave, stesso contenuto, il provider sovrascrive. Non esiste un nuovo tentativo con lo stesso archivio: ogni tentativo e' un nuovo caricamento. La pulizia in caso di
 * errore e' `removeImportedFiles` (task 8c).
 */

export const UPLOAD_CONCURRENCY = 4;

function corrupt(): never {
  throw new ImportError("corrupt", IMPORT_ERROR_MESSAGES.corrupt);
}

function openZip(path: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true, autoClose: false, decodeStrings: false }, (e, zip) => (e || !zip ? reject(e) : resolve(zip)));
  });
}

/** Le voci `files/...` che servono, per nome (senza `files/`). */
async function collectEntries(zip: yauzl.ZipFile, wanted: Set<string>): Promise<Map<string, yauzl.Entry>> {
  const found = new Map<string, yauzl.Entry>();
  await new Promise<void>((resolve, reject) => {
    zip.on("error", reject);
    zip.on("end", resolve);
    zip.on("entry", (entry: yauzl.Entry) => {
      const name = (entry.fileName as unknown as Buffer).toString("utf8");
      if (name.startsWith("files/") && wanted.has(name.slice(6))) found.set(name.slice(6), entry);
      zip.readEntry();
    });
    zip.readEntry();
  });
  return found;
}

async function uploadOne(provider: StorageProvider, zip: yauzl.ZipFile, entry: yauzl.Entry, file: PlannedFile): Promise<void> {
  const source = await new Promise<NodeJS.ReadableStream>((resolve, reject) => {
    zip.openReadStream(entry, (e, s) => (e || !s ? reject(e) : resolve(s)));
  });
  let written = 0;
  // Transform e non un ascolto di 'data': questo metterebbe il flusso in lettura e svuoterebbe il file.
  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      written += chunk.length;
      cb(null, chunk);
    },
  });
  source.on("error", (e) => counter.destroy(e));
  source.pipe(counter);
  await provider.putStream(file.mappedKey, counter, "application/octet-stream");
  if (written !== entry.uncompressedSize || written !== file.size) corrupt();
}

/** Carica i file pianificati con concorrenza limitata. Ritorna le chiavi mappate caricate. */
export async function uploadArchiveFiles(provider: StorageProvider, zipPath: string, files: PlannedFile[]): Promise<string[]> {
  if (!files.length) return [];
  let zip: yauzl.ZipFile;
  try {
    zip = await openZip(zipPath);
  } catch {
    return corrupt();
  }
  try {
    const entries = await collectEntries(zip, new Set(files.map((f) => f.key)));
    const uploaded: string[] = [];
    let next = 0;
    let failed: unknown = null;
    const worker = async () => {
      while (failed === null) {
        const file = files[next++];
        if (!file) return;
        const entry = entries.get(file.key);
        if (!entry) corrupt();
        try {
          await uploadOne(provider, zip, entry, file);
          uploaded.push(file.mappedKey);
        } catch (error) {
          failed = error;
          throw error;
        }
      }
    };
    const results = await Promise.allSettled(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, files.length) }, worker));
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    if (rejected) throw rejected.reason;
    return uploaded;
  } finally {
    zip.close();
  }
}

const DELETE_BATCH = 500;

/**
 * Toglie esattamente le chiavi che il job ha caricato (`ImportJob.uploadedKeys`), a lotti: mai l'intero prefisso,
 * perche' tra l'upload e la copia l'azienda e' usabile e un file dell'utente sotto `org/<id>/` non va toccato.
 * Idempotente. Un id azienda con caratteri strani e' rifiutato; una chiave fuori dal prefisso dell'azienda o sotto
 * `imports/` e' ignorata.
 */
export async function removeImportedFiles(provider: StorageProvider, organizationId: string, keys: string[]): Promise<{ deleted: number }> {
  const prefix = organizationKeyPrefix(organizationId);
  assertAllowedPrefix(prefix);
  const keep = `${prefix}imports/`;
  const own = keys.filter((k) => k.startsWith(prefix) && !k.startsWith(keep));
  let deleted = 0;
  for (let i = 0; i < own.length; i += DELETE_BATCH) {
    deleted += (await provider.deleteMany(own.slice(i, i + DELETE_BATCH))).deleted;
  }
  return { deleted };
}

/** Dopo l'esito (riuscito o no): lo spazio occupato va riletto dal database. */
export function finishImportStorage(organizationId: string): void {
  invalidateStorageUsed(organizationId);
}

/** Avvisi per gli allegati la cui `fileSize` dichiarata non coincide col file dell'archivio (la quota usa `fileSize`). */
export async function attachmentSizeWarnings(scratchUrl: string, files: PlannedFile[]): Promise<string[]> {
  const sizes = new Map(files.map((f) => [f.key, f.size]));
  const client = await connect(scratchUrl);
  try {
    const { rows } = await client.query<{ storageKey: string; fileSize: string | number }>(`SELECT "storageKey", "fileSize" FROM public."Attachment"`);
    const n = rows.filter((r) => sizes.has(r.storageKey) && Number(r.fileSize) !== sizes.get(r.storageKey)).length;
    if (!n) return [];
    return [n === 1 ? "1 allegato ha una dimensione dichiarata diversa dal file" : `${n} allegati hanno una dimensione dichiarata diversa dal file`];
  } finally {
    await client.end().catch(() => undefined);
  }
}
