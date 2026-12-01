import { createReadStream, createWriteStream } from "node:fs";
import { open, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import yazl from "yazl";
import { NotFoundError } from "@/lib/errors";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import type { StorageProvider } from "@/lib/storage/types";
import type { ArchiveManifest } from "./export.manifest";
import { rewriteMode } from "./export.rewrite";

/**
 * File dell'azienda e zip dell'archivio.
 *
 * Il flusso (lo collega il job): copia con privacy, `collectFileRefs` sul
 * temporaneo con le chiavi ANCORA ORIGINALI, riscrittura degli id, dump, e solo
 * alla fine `writeArchiveZip`: legge dallo storage con la chiave vecchia e
 * scrive in `files/` con quella nuova (`rewriteKey`).
 *
 * Il formato dello zip lo detta il desktop (`desktop/src-tauri/src/export.rs`):
 * voci `manifest.json` (JSON indentato), `dump.backup`, `files/` e dentro
 * `files/` l'albero dei file in ordine di nome, tutte `Stored` (senza
 * compressione), scritte su `<target>.part` e rinominate a lavoro finito.
 */

export type FileRef = { key: string; source: { table: string; column: string } };

/** Prefisso delle chiavi che il desktop ritrova: l'azienda dell'archivio (vedi `ARCHIVE_ORGANIZATION_ID` in export.dump.ts). */
const ARCHIVE_ORG = "default-organization";

// ---------------------------------------------------------------------------
// Raccolta
// ---------------------------------------------------------------------------

/** L'unica azienda del temporaneo. */
async function onlyOrganizationId(client: pg.Client): Promise<string> {
  const { rows } = await client.query<{ id: string }>(`SELECT id FROM "Organization"`);
  if (rows.length !== 1) throw new Error(`Il database temporaneo deve avere una sola azienda, ne ha ${rows.length}`);
  return rows[0].id;
}

/**
 * Una firma e' del profilo dell'utente, non dell'azienda: puo' stare sotto
 * `org/<altra azienda>/`. Qui conta solo quella dell'azienda esportata, o una
 * chiave senza prefisso `org/` (le piu' vecchie).
 */
function signatureBelongs(key: string, organizationId: string): boolean {
  return key.startsWith(`org/${organizationId}/`) || !key.startsWith("org/");
}

/**
 * Le chiavi dello storage che le righe del temporaneo referenziano:
 * `Attachment.storageKey`, `QuotePdf.storageKey`,
 * `OrganizationSettings.brandLogoStorageKey`, `UserProfile.signatureStorageKey`
 * (solo dell'azienda esportata o senza prefisso), le tre chiavi di
 * `QuoteVersion.snapshot->'assets'` e le chiavi di `QuoteVersion.assetManifest`.
 * Deduplicate (vale la prima origine). Da chiamare PRIMA di `rewriteIds`.
 *
 * `exporterId` (l'id originale dell'esportatore): del `UserProfile` conta solo
 * il suo. Quando si raccoglie, la copia con privacy ha lasciato nel temporaneo
 * le righe dei profili degli altri membri e le loro firme si azzerano solo
 * dopo (`applyArchiveRules`): senza questo filtro il file di una firma altrui
 * finirebbe nello zip anche se la riga e' azzerata.
 */
export async function collectFileRefs(client: pg.Client, exporterId: string): Promise<FileRef[]> {
  const organizationId = await onlyOrganizationId(client);
  const sources: { table: string; column: string; sql: string; params?: unknown[] }[] = [
    { table: "Attachment", column: "storageKey", sql: `SELECT "storageKey" AS key FROM "Attachment"` },
    { table: "QuotePdf", column: "storageKey", sql: `SELECT "storageKey" AS key FROM "QuotePdf"` },
    { table: "OrganizationSettings", column: "brandLogoStorageKey", sql: `SELECT "brandLogoStorageKey" AS key FROM "OrganizationSettings"` },
    {
      table: "UserProfile",
      column: "signatureStorageKey",
      sql: `SELECT "signatureStorageKey" AS key FROM "UserProfile" WHERE "userId" = $1`,
      params: [exporterId],
    },
    ...(["clientLogoKey", "brandLogoKey", "issuerSignatureKey"] as const).map((name) => ({
      table: "QuoteVersion",
      column: `snapshot.assets.${name}`,
      sql: `SELECT snapshot->'assets'->>'${name}' AS key FROM "QuoteVersion"
             WHERE jsonb_typeof(snapshot->'assets') = 'object'`,
    })),
    {
      table: "QuoteVersion",
      column: "assetManifest",
      // Il manifest e' per ruolo (`{ brandLogo: { key, size, copied, mimeType } }`, vedi `buildManifest`):
      // la chiave dello storage sta dentro al valore, non e' il nome della voce.
      sql: `SELECT e.value->>'key' AS key FROM "QuoteVersion", jsonb_each(
              CASE WHEN jsonb_typeof("assetManifest") = 'object' THEN "assetManifest" ELSE '{}'::jsonb END) AS e
             WHERE jsonb_typeof(e.value) = 'object'`,
    },
  ];
  const seen = new Map<string, FileRef>();
  for (const s of sources) {
    const { rows } = await client.query<{ key: string | null }>(s.sql, s.params);
    for (const { key } of rows) {
      if (!key || seen.has(key)) continue;
      if (s.table === "UserProfile" && !signatureBelongs(key, organizationId)) continue;
      seen.set(key, { key, source: { table: s.table, column: s.column } });
    }
  }
  return [...seen.values()];
}

/**
 * Azzera nel temporaneo le firme dei profili che stanno sotto un'altra azienda
 * (`signatureStorageKey`, `signatureMimeType`, `signatureUrl`): il file non va
 * nell'archivio, quindi la riga non deve puntarci. Da chiamare prima di
 * `rewriteIds`, con l'id originale dell'azienda esportata.
 */
export async function clearForeignSignatures(client: pg.Client, organizationId: string): Promise<number> {
  const res = await client.query(
    `UPDATE "UserProfile"
        SET "signatureStorageKey" = NULL, "signatureMimeType" = NULL, "signatureUrl" = NULL
      WHERE "signatureStorageKey" IS NOT NULL
        AND left("signatureStorageKey", 4) = 'org/'
        AND left("signatureStorageKey", length($1::text)) <> $1::text`,
    [`org/${organizationId}/`],
  );
  return res.rowCount ?? 0;
}

/** L'esportatore come lo vede `rewriteIds`: l'id vecchio e quello che prende nell'archivio. */
export type KeyOwner = { oldId: string; newId: string };

/**
 * Il nome che una chiave dello storage ha nell'archivio: lo stesso che
 * `rewriteIds` scrive nelle righe. Riproduce i due modi della riscrittura, nello
 * stesso ordine (prima l'esportatore, poi l'azienda): un id cuid (`substring`)
 * si sostituisce ovunque nella chiave (anche in `users/<id>/` delle firme),
 * ogni altro id solo come prefisso `org/<id>/` (l'esportatore in quel modo non
 * cambia mai una chiave). Il test d'integrazione confronta questa funzione con
 * le righe riscritte davvero.
 */
export function rewriteKey(key: string, oldOrgId: string, owner?: KeyOwner): string {
  let out = key;
  if (owner && owner.oldId !== owner.newId && rewriteMode(owner.oldId) === "substring") {
    out = out.split(owner.oldId).join(owner.newId);
  }
  if (oldOrgId === ARCHIVE_ORG) return out;
  if (rewriteMode(oldOrgId) === "substring") return out.split(oldOrgId).join(ARCHIVE_ORG);
  const prefix = `org/${oldOrgId}/`;
  return out.startsWith(prefix) ? `org/${ARCHIVE_ORG}/${out.slice(prefix.length)}` : out;
}

// ---------------------------------------------------------------------------
// Zip
// ---------------------------------------------------------------------------

/** Una voce di `files/` e' valida se la accetta il desktop: stessa regola di `LocalFileStorageProvider.resolve`. */
const desktopRules = new LocalFileStorageProvider(tmpdir());
function isDesktopKey(key: string): boolean {
  try {
    desktopRules.resolve(key);
    return true;
  } catch {
    return false;
  }
}

const ZIP64_LIMIT = 0xffffffff;

export type WriteArchiveOptions = {
  target: string;
  manifest: ArchiveManifest;
  dumpPath: string;
  refs: FileRef[];
  storage: StorageProvider;
  oldOrgId: string;
  /** L'esportatore (id vecchio e nuovo), per le chiavi che contengono il suo id (la firma). */
  owner?: KeyOwner;
  /** Letture in parallelo (default 4); le voci entrano nello zip comunque in ordine di nome. */
  concurrency?: number;
  /** Data delle voci (default: adesso). Si scrive in UTC, senza dipendere dal fuso del server. */
  modified?: Date;
  /** Dimensione del dump da cui la sua voce e' zip64 (default 4 GB); parametro per le prove. */
  zip64Threshold?: number;
};

export type WriteArchiveResult = {
  files: number;
  bytes: number;
  /** Chiavi originali che lo storage non ha (l'esportazione riesce lo stesso). */
  missing: string[];
  /** Chiavi originali escluse: di un'altra azienda o non valide per il desktop. */
  invalid: string[];
};

type Planned = { oldKey: string; name: string };

function plan(refs: FileRef[], oldOrgId: string, owner?: KeyOwner): { files: Planned[]; invalid: string[] } {
  const files = new Map<string, Planned>();
  const invalid: string[] = [];
  for (const { key } of refs) {
    const foreign = key.startsWith("org/") && !key.startsWith(`org/${oldOrgId}/`);
    const name = rewriteKey(key, oldOrgId, owner);
    if (foreign || !isDesktopKey(name)) {
      if (!invalid.includes(key)) invalid.push(key);
      continue;
    }
    if (!files.has(name)) files.set(name, { oldKey: key, name });
  }
  return { files: [...files.values()], invalid };
}

type Dir = { dirs: Map<string, Dir>; files: Map<string, Planned> };

/** Le voci di `files/` nell'ordine di `add_dir`: per cartella, in ordine di nome, scendendo nelle sottocartelle. */
function treeOrder(files: Planned[]): ({ dir: string } | { file: Planned })[] {
  const root: Dir = { dirs: new Map(), files: new Map() };
  for (const f of files) {
    const parts = f.name.split("/");
    let at = root;
    for (const part of parts.slice(0, -1)) {
      let next = at.dirs.get(part);
      if (!next) at.dirs.set(part, (next = { dirs: new Map(), files: new Map() }));
      at = next;
    }
    at.files.set(parts[parts.length - 1], f);
  }
  const out: ({ dir: string } | { file: Planned })[] = [];
  const walk = (dir: Dir, prefix: string) => {
    const names = [...new Set([...dir.dirs.keys(), ...dir.files.keys()])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const name of names) {
      const sub = dir.dirs.get(name);
      if (sub) {
        out.push({ dir: `${prefix}${name}/` });
        walk(sub, `${prefix}${name}/`);
      } else out.push({ file: dir.files.get(name)! });
    }
  };
  walk(root, "files/");
  return out;
}

/** Un flusso gia' aperto in anticipo, o l'esito della sua apertura. */
type Opened = { stream: Readable | null; failed: unknown };

/** Data DOS "come UTC": yazl legge i componenti in ora locale, quindi si passano quelli UTC. */
function dosDate(date: Date): Date {
  return new Date(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
  );
}

/**
 * Scrive l'archivio in `<target>.part` e lo rinomina. I file vanno dallo
 * storage allo zip in flusso, mai interi in memoria (al piu' `concurrency`
 * flussi aperti). Una chiave che lo storage non ha finisce in `missing`; ogni
 * altro errore di lettura ferma l'esportazione e non lascia ne' zip ne' `.part`.
 */
export async function writeArchiveZip(opts: WriteArchiveOptions): Promise<WriteArchiveResult> {
  const { target, storage, oldOrgId } = opts;
  const concurrency = Math.max(1, opts.concurrency ?? 4);
  const part = `${target}.part`;
  const mtime = dosDate(opts.modified ?? new Date());
  const entryOptions = { compress: false, mtime, forceDosTimestamp: true } as const;
  const { files, invalid } = plan(opts.refs, oldOrgId, opts.owner);
  const order = treeOrder(files);
  const result: WriteArchiveResult = { files: 0, bytes: 0, missing: [], invalid };

  const zip = new yazl.ZipFile();
  const done = pipeline(zip.outputStream, createWriteStream(part)).then(
    () => null,
    (error: unknown) => error ?? new Error("Scrittura dello zip interrotta"),
  );
  // Se la scrittura del file fallisce lo zip non viene piu' letto: ogni attesa del ciclo corre contro questo.
  const writeFailure = new Promise<never>((_, reject) => {
    void done.then((error) => {
      if (error) reject(error);
    });
  });
  writeFailure.catch(() => {});
  const guard = <T>(promise: Promise<T>): Promise<T> => Promise.race([promise, writeFailure]);

  const opened = new Map<number, Promise<Opened>>();
  const live = new Set<Readable>();

  const openAt = (i: number): Promise<Opened> => {
    const item = order[i];
    if (!item || !("file" in item)) return Promise.resolve({ stream: null, failed: null });
    return storage.getStream(item.file.oldKey).then(
      (stream) => {
        live.add(stream);
        // Un errore prima che lo zip lo consumi (socket scaduto) non e' un'eccezione non gestita: si riapre al momento.
        stream.on("error", () => {});
        return { stream, failed: null } as Opened;
      },
      (failed: unknown) => ({ stream: null, failed }),
    );
  };

  /** Mette un flusso nello zip e aspetta che lo zip l'abbia letto tutto. */
  const feed = async (source: Readable, name: string, options: Record<string, unknown>, countBytes: boolean) => {
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        if (countBytes) result.bytes += chunk.length;
        callback(null, chunk);
      },
    });
    zip.addReadStream(counter, name, options);
    await guard(pipeline(source, counter));
  };

  try {
    zip.addBuffer(Buffer.from(JSON.stringify(opts.manifest, null, 2)), "manifest.json", entryOptions);
    const dumpSize = (await stat(opts.dumpPath)).size;
    await feed(
      createReadStream(opts.dumpPath),
      "dump.backup",
      { ...entryOptions, size: dumpSize, forceZip64Format: dumpSize >= (opts.zip64Threshold ?? ZIP64_LIMIT) },
      false,
    );
    zip.addEmptyDirectory("files/", { mtime, forceDosTimestamp: true });

    for (let i = 0; i < Math.min(concurrency, order.length); i++) opened.set(i, openAt(i));
    for (let i = 0; i < order.length; i++) {
      const next = i + concurrency;
      if (next < order.length) opened.set(next, openAt(next));
      const item = order[i];
      if ("dir" in item) {
        zip.addEmptyDirectory(item.dir, { mtime, forceDosTimestamp: true });
        continue;
      }
      let current = await guard(opened.get(i)!);
      opened.delete(i);
      if (current.stream?.destroyed) {
        live.delete(current.stream);
        current = await guard(openAt(i));
      }
      if (current.failed) {
        if (current.failed instanceof NotFoundError) {
          result.missing.push(item.file.oldKey);
          continue;
        }
        throw current.failed;
      }
      const stream = current.stream!;
      await feed(stream, `files/${item.file.name}`, entryOptions, true);
      live.delete(stream);
      result.files++;
    }
    zip.end();
    const error = await done;
    if (error) throw error;
    const handle = await open(part, "r+");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(part, target);
    return result;
  } catch (error) {
    for (const stream of live) stream.destroy();
    for (const pending of opened.values()) void pending.then((o) => o.stream?.destroy());
    (zip.outputStream as Readable).destroy();
    await done;
    await rm(part, { force: true });
    throw error;
  }
}
