import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { NotFoundError, StorageUnavailableError, ValidationError } from "@/lib/errors";
import { MAX_PARTS, MAX_PART_BYTES, sortAndValidateParts, type MultipartPart } from "./multipart";
import { assertAllowedPrefix } from "./prefix";
import type { StorageProvider } from "./types";

/**
 * Storage su disco, non ancora collegato a createStorageProvider(): i file
 * stanno sotto una radice, `HUB_FILES_DIR`.
 * La chiave è il percorso relativo, con
 * `/` come separatore su ogni sistema.
 *
 * Le chiavi le genera l'app (src/lib/storage/index.ts) e sono già percorsi
 * sicuri. `resolve` le ricontrolla lo stesso: una chiave arriva dal database,
 * e un database importato o manomesso non deve poter leggere o scrivere fuori
 * dalla radice.
 */
/** Cartella (sotto la radice) con le parti dei caricamenti in corso. */
const MULTIPART_DIR = ".multipart";

export class LocalFileStorageProvider implements StorageProvider {
  readonly backend = "local" as const;
  private readonly root: string;

  constructor(root: string) {
    if (!path.isAbsolute(root)) {
      throw new Error(`La cartella dei file deve essere un percorso assoluto: "${root}"`);
    }
    this.root = path.resolve(root);
  }

  /**
   * Percorso sul disco di una chiave, sempre dentro la radice. Rifiuta:
   * - `\` e `:` (separatore di Windows, lettere di unità, flussi alternativi
   *   NTFS come `file.pdf:nascosto`);
   * - percorsi assoluti e segmenti vuoti, `.` e `..`;
   * - il byte nullo.
   * In ultimo verifica che il percorso risolto non esca dalla radice.
   */
  resolve(key: string): string {
    const segments = key.split("/");
    const invalid =
      key.length === 0 ||
      /[\\:\0]/.test(key) ||
      segments.some((s) => s === "" || s === "." || s === "..");
    const full = path.resolve(this.root, ...segments);
    const relative = path.relative(this.root, full);
    const outside =
      relative === "" ||
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative);
    if (invalid || outside) {
      throw new Error(`Chiave di storage non valida: "${key}"`);
    }
    return full;
  }

  /**
   * Scrive su un file temporaneo nella stessa cartella, lo porta su disco e
   * poi lo rinomina: un crash lascia al più un `.tmp` orfano, mai mezzo file
   * al posto di quello buono. Lo stesso nome sovrascrive (le chiavi delle
   * versioni di preventivo si riscrivono alla rigenerazione).
   */
  async put(key: string, data: Buffer): Promise<void> {
    const target = this.resolve(key);
    const temp = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
    try {
      await mkdir(path.dirname(target), { recursive: true });
      const file = await open(temp, "wx");
      try {
        await file.writeFile(data);
        await file.sync();
      } finally {
        await file.close();
      }
      await renameWithRetry(temp, target);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {});
      throw unavailable("put", key, error);
    }
  }

  /** Come `put`: file temporaneo, `sync`, rename. Il flusso non finisce mai tutto in memoria. */
  async putStream(key: string, body: Readable): Promise<void> {
    const target = this.resolve(key);
    const temp = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
    try {
      await mkdir(path.dirname(target), { recursive: true });
      await pipeline(body, createWriteStream(temp, { flags: "wx" }));
      const file = await open(temp, "r+");
      try {
        await file.sync();
      } finally {
        await file.close();
      }
      await renameWithRetry(temp, target);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {});
      throw unavailable("putStream", key, error);
    }
  }

  async get(key: string): Promise<Buffer> {
    const target = this.resolve(key);
    try {
      return await readFile(target);
    } catch (error) {
      if (errorCode(error) === "ENOENT") throw new NotFoundError("File non trovato");
      throw unavailable("get", key, error);
    }
  }

  /**
   * Il flusso si apre subito: un file che non c'e' e' `NotFoundError` qui, non
   * all'inizio della lettura.
   */
  async getStream(key: string): Promise<Readable> {
    const target = this.resolve(key);
    const file = await open(target, "r").catch((error: unknown) => {
      if (errorCode(error) === "ENOENT") throw new NotFoundError("File non trovato");
      throw unavailable("getStream", key, error);
    });
    return file.createReadStream({ autoClose: true });
  }

  /** Come S3: cancellare una chiave che non c'è non è un errore. */
  async delete(key: string): Promise<void> {
    const target = this.resolve(key);
    try {
      await rm(target, { force: true });
    } catch (error) {
      throw unavailable("delete", key, error);
    }
  }

  /**
   * Visita ricorsiva della cartella del prefisso. Le chiavi tornano con `/`
   * come separatore; i file temporanei di `put` (`.nome.uuid.tmp`) non sono
   * file dell'app e si saltano.
   */
  async *listKeys(prefix: string): AsyncIterable<string> {
    assertAllowedPrefix(prefix);
    const base = prefix.slice(0, -1);
    yield* this.walk(base, this.resolve(base));
  }

  private async *walk(keyDir: string, dir: string): AsyncGenerator<string> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return;
      throw unavailable("listKeys", keyDir, error);
    }
    for (const entry of entries) {
      const key = `${keyDir}/${entry.name}`;
      if (entry.isDirectory() && entry.name === MULTIPART_DIR) continue;
      if (entry.isDirectory()) yield* this.walk(key, path.join(dir, entry.name));
      else if (entry.isFile() && !/^\..*\.tmp$/.test(entry.name)) yield key;
    }
  }

  /** Toglie i file e poi le cartelle rimaste vuote, risalendo fino alla radice (esclusa). */
  async deleteMany(keys: string[]): Promise<{ deleted: number }> {
    const targets = keys.map((key) => ({ key, target: this.resolve(key) }));
    let deleted = 0;
    for (const { key, target } of targets) {
      try {
        await rm(target, { force: true });
        deleted++;
      } catch (error) {
        throw unavailable("deleteMany", key, error);
      }
    }
    const dirs = new Set(targets.map(({ target }) => path.dirname(target)));
    for (const start of dirs) {
      for (let dir = start; dir !== this.root && dir.startsWith(this.root + path.sep); dir = path.dirname(dir)) {
        try {
          await rmdir(dir);
        } catch {
          break; // non vuota o gia' sparita
        }
      }
    }
    return { deleted };
  }

  /** Nessun URL diretto: i byte passano dai route handler (OFFLINE_MODE.md 7.4). */
  getUrl(): string | null {
    return null;
  }

  /** Lo storage locale non esiste nel cloud: un download da link qui e' un errore di programma. */
  async presignGet(): Promise<string> {
    throw new Error("Lo storage locale non ha link di download");
  }

  /** Cartella delle parti di un caricamento: `<radice>/.multipart/<uploadId>`. */
  private partsDir(uploadId: string): string {
    if (!/^[A-Za-z0-9-]+$/.test(uploadId)) throw new Error("uploadId non valido");
    return path.join(this.root, MULTIPART_DIR, uploadId);
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- il tipo di contenuto non serve su disco
  async createMultipart(key: string, _contentType?: string): Promise<{ uploadId: string }> {
    this.resolve(key);
    const uploadId = randomUUID();
    try {
      await mkdir(this.partsDir(uploadId), { recursive: true });
    } catch (error) {
      throw unavailable("createMultipart", key, error);
    }
    return { uploadId };
  }

  /** Su disco non ci sono URL firmati: il client usa la rotta dell'app, che chiama `uploadPart`. */
  async presignPart(): Promise<null> {
    return null;
  }

  /** Scrive la parte su disco (con fsync) e ne restituisce l'etag, lo sha256. Solo disco, usato dalla rotta. */
  async uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: Readable,
  ): Promise<{ etag: string }> {
    this.resolve(key);
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_PARTS) {
      throw new Error(`Numero di parte non valido: ${partNumber}`);
    }
    const dir = this.partsDir(uploadId);
    const target = path.join(dir, `part-${partNumber}`);
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      const hash = createHash("sha256");
      let bytes = 0;
      // Un solo passaggio: conta, calcola lo sha256 e blocca la parte che supera il tetto.
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          bytes += chunk.length;
          if (bytes > MAX_PART_BYTES) {
            callback(new ValidationError(`La parte supera il massimo di ${MAX_PART_BYTES} byte`));
            return;
          }
          hash.update(chunk);
          callback(null, chunk);
        },
      });
      await pipeline(body, meter, createWriteStream(temp, { flags: "wx" }));
      const file = await open(temp, "r+");
      try {
        await file.sync();
      } finally {
        await file.close();
      }
      await renameWithRetry(temp, target);
      return { etag: hash.digest("hex") };
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {});
      if (error instanceof ValidationError) throw error;
      throw unavailable("uploadPart", key, error);
    }
  }

  /** Concatena le parti in ordine su un temporaneo, verifica gli etag, rinomina e toglie la cartella delle parti. */
  async completeMultipart(
    key: string,
    uploadId: string,
    parts: MultipartPart[],
  ): Promise<{ size: number }> {
    const sorted = sortAndValidateParts(parts);
    const target = this.resolve(key);
    const dir = this.partsDir(uploadId);
    const temp = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
    try {
      await mkdir(path.dirname(target), { recursive: true });
      const out = await open(temp, "wx");
      let size = 0;
      try {
        for (const part of sorted) {
          const hash = createHash("sha256");
          const input = createReadStream(path.join(dir, `part-${part.partNumber}`));
          try {
            for await (const chunk of input) {
              hash.update(chunk);
              size += (chunk as Buffer).length;
              await out.write(chunk as Buffer);
            }
          } catch (error) {
            if (errorCode(error) === "ENOENT") {
              throw new ValidationError(`Parte ${part.partNumber} mancante`);
            }
            throw error;
          }
          if (hash.digest("hex") !== part.etag) {
            throw new ValidationError(`Etag della parte ${part.partNumber} non corrisponde`);
          }
        }
        await out.sync();
      } finally {
        await out.close().catch(() => {});
      }
      await renameWithRetry(temp, target);
      await rm(dir, { recursive: true, force: true });
      return { size };
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {});
      if (error instanceof ValidationError) throw error;
      throw unavailable("completeMultipart", key, error);
    }
  }

  async abortMultipart(key: string, uploadId: string): Promise<void> {
    try {
      await rm(this.partsDir(uploadId), { recursive: true, force: true });
    } catch (error) {
      throw unavailable("abortMultipart", key, error);
    }
  }
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

/**
 * Un errore del disco diventa StorageUnavailableError (503): l'originale va
 * nei log, all'utente un messaggio che dice cosa succede. Il disco pieno ha
 * il suo, perché è la causa che l'utente può risolvere da solo.
 */
function unavailable(operation: string, key: string, error: unknown): StorageUnavailableError {
  console.error(`[storage:local] ${operation} ${key} fallita:`, error);
  const message =
    errorCode(error) === "ENOSPC"
      ? "Spazio su disco esaurito: il file non è stato salvato."
      : "Cartella dei file non accessibile: riprova, e se si ripete controlla lo spazio e i permessi della cartella dati.";
  return new StorageUnavailableError(message, { cause: error });
}

/**
 * Su Windows `rename` sopra un file che qualcuno sta leggendo (una richiesta
 * in corso, l'antivirus) fallisce per qualche millisecondo con EPERM o EBUSY:
 * qualche tentativo ravvicinato, poi l'errore vero.
 */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = errorCode(error);
      if (attempt >= 5 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20 * attempt));
    }
  }
}
