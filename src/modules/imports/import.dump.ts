import { open, type FileHandle } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createInflate } from "node:zlib";
import { ImportError } from "./import.types";

/**
 * Lettore del formato custom di pg_dump (-Fc), versioni 1.14 e 1.15 (PostgreSQL 16).
 *
 * L'archivio e' NON fidato: non si esegue mai nessun testo SQL che contiene
 * (defn, copyStmt, ...). Se ne leggono solo la struttura e i dati delle righe,
 * che poi si caricano con COPY scritti da noi.
 */

export const MAX_TOC_ENTRIES = 200_000;
export const MAX_TOC_STRING = 1024 * 1024;
export const MAX_TOC_BYTES = 128 * 1024 * 1024;
/** Un singolo blocco di dati compressi: pg_dump ne scrive di pochi KB. */
const MAX_CHUNK = 64 * 1024 * 1024;

const BLK_DATA = 1;
const OFFSET_NOT_SET = 1;
const OFFSET_SET = 2;
const OFFSET_NO_DATA = 3;

export type DumpCompression = "none" | "gzip";

export type DumpEntry = {
  dumpId: number;
  desc: string;
  namespace: string | null;
  tag: string | null;
  /** Solo per le voci "TABLE DATA"; resta un dato, non va mai eseguito. */
  copyStmt: string | null;
  dataState: "set" | "not-set" | "no-data";
  offset: number | null;
};

export type DumpToc = {
  version: { major: number; minor: number };
  compression: DumpCompression;
  entries: DumpEntry[];
};

export type DumpTable = {
  entry: DumpEntry;
  table: string;
  columns: string[];
};

const corrupt = (msg: string) => new ImportError("corrupt", `Dump non valido: ${msg}`);

/** Lettore a buffer su file. */
class FileReader {
  private buf: Buffer = Buffer.alloc(0);
  private bufStart = 0;
  pos = 0;
  intSize = 4;
  offSize = 8;

  constructor(
    private readonly fh: FileHandle,
    readonly size: number,
  ) {}

  async bytes(n: number, max: number): Promise<Buffer> {
    if (!Number.isSafeInteger(n) || n < 0 || n > max) throw corrupt("lunghezza fuori limite");
    if (n > this.size - this.pos) throw corrupt("file troncato");
    if (n === 0) return Buffer.alloc(0);
    const end = this.bufStart + this.buf.length;
    if (this.pos < this.bufStart || this.pos + n > end) {
      const len = Math.min(Math.max(n, 65536), this.size - this.pos);
      const b = Buffer.alloc(len);
      let got = 0;
      while (got < len) {
        const r = await this.fh.read(b, got, len - got, this.pos + got);
        if (r.bytesRead === 0) throw corrupt("file troncato");
        got += r.bytesRead;
      }
      this.buf = b;
      this.bufStart = this.pos;
    }
    const out = this.buf.subarray(this.pos - this.bufStart, this.pos - this.bufStart + n);
    this.pos += n;
    return out;
  }

  async byte(): Promise<number> {
    return (await this.bytes(1, 1))[0];
  }

  /** ReadInt di pg_dump: byte di segno, poi intSize byte little-endian. */
  async int(): Promise<number> {
    const sign = await this.byte();
    const b = await this.bytes(this.intSize, 8);
    let v = 0;
    for (let i = this.intSize - 1; i >= 0; i--) v = v * 256 + b[i];
    if (!Number.isSafeInteger(v)) throw corrupt("intero fuori limite");
    return sign ? -v : v;
  }

  /** ReadStr: lunghezza (negativa = NULL) poi byte. */
  async str(): Promise<string | null> {
    const len = await this.int();
    if (len < 0) return null;
    return (await this.bytes(len, MAX_TOC_STRING)).toString("utf8");
  }

  /** ReadOffset: flag e offSize byte little-endian. */
  async offset(): Promise<{ state: DumpEntry["dataState"]; offset: number | null }> {
    const flag = await this.byte();
    const b = await this.bytes(this.offSize, 8);
    let v = 0;
    for (let i = this.offSize - 1; i >= 0; i--) v = v * 256 + b[i];
    if (!Number.isSafeInteger(v)) throw corrupt("offset fuori limite");
    if (flag === OFFSET_SET) return { state: "set", offset: v };
    if (flag === OFFSET_NOT_SET) return { state: "not-set", offset: null };
    if (flag === OFFSET_NO_DATA) return { state: "no-data", offset: null };
    throw corrupt("flag di offset sconosciuto");
  }
}

async function readHeader(r: FileReader): Promise<{ version: DumpToc["version"]; compression: DumpCompression }> {
  const magic = await r.bytes(5, 5).catch(() => null);
  if (!magic || magic.toString("latin1") !== "PGDMP") {
    throw new ImportError("not-an-archive", "Il file non e' un dump custom di PostgreSQL");
  }
  const major = await r.byte();
  const minor = await r.byte();
  await r.byte(); // revisione
  if (major !== 1 || (minor !== 14 && minor !== 15)) {
    throw new ImportError("format-unsupported", `Versione del dump non supportata: ${major}.${minor}`);
  }
  const intSize = await r.byte();
  if (intSize < 1 || intSize > 8) throw corrupt("dimensione intera assurda");
  r.intSize = intSize;
  const offSize = await r.byte();
  if (offSize < 1 || offSize > 8) throw corrupt("dimensione offset assurda");
  r.offSize = offSize;
  const format = await r.byte();
  if (format !== 1) throw new ImportError("format-unsupported", "Il dump non e' in formato custom");

  let compression: DumpCompression;
  if (minor >= 15) {
    const algo = await r.byte();
    if (algo === 0) compression = "none";
    else if (algo === 1) compression = "gzip";
    else if (algo === 2 || algo === 3) {
      throw new ImportError(
        "format-unsupported",
        "Compressione lz4/zstd non supportata: rifare il dump con gzip o senza compressione",
      );
    } else throw corrupt("algoritmo di compressione sconosciuto");
  } else {
    const level = await r.int();
    if (level === 0) compression = "none";
    else if (level === -1 || (level >= 1 && level <= 9)) compression = "gzip";
    else throw corrupt("livello di compressione sconosciuto");
  }
  // data di creazione (sec, min, ora, giorno, mese, anno, isdst), poi tre stringhe
  for (let i = 0; i < 7; i++) await r.int();
  for (let i = 0; i < 3; i++) await r.str();
  return { version: { major, minor }, compression };
}

/** Legge l'intestazione e tutto il TOC, tenendo solo i campi che servono. */
export async function readDumpToc(path: string): Promise<DumpToc> {
  const fh = await open(path, "r");
  try {
    const { size } = await fh.stat();
    const r = new FileReader(fh, size);
    const { version, compression } = await readHeader(r);
    const count = await r.int();
    if (count < 0 || count > MAX_TOC_ENTRIES) throw corrupt("troppe voci nel TOC");
    const tocStart = r.pos;
    const entries: DumpEntry[] = [];
    for (let i = 0; i < count; i++) {
      if (r.pos - tocStart > MAX_TOC_BYTES) throw corrupt("TOC troppo grande");
      const dumpId = await r.int();
      await r.int(); // hadDumper
      await r.str(); // tableoid
      await r.str(); // oid
      const tag = await r.str();
      const desc = await r.str();
      await r.int(); // section
      await r.str(); // defn: testo SQL non fidato, scartato
      await r.str(); // dropStmt
      const copyStmt = await r.str();
      const namespace = await r.str();
      await r.str(); // tablespace
      await r.str(); // tableam
      await r.str(); // owner
      await r.str(); // withOids
      for (let d = 0; ; d++) {
        if (d > MAX_TOC_ENTRIES) throw corrupt("troppe dipendenze");
        if ((await r.str()) === null) break;
      }
      const { state, offset } = await r.offset();
      if (desc === null) throw corrupt("voce senza tipo");
      entries.push({
        dumpId,
        desc,
        namespace,
        tag,
        copyStmt: desc === "TABLE DATA" ? copyStmt : null,
        dataState: state,
        offset,
      });
    }
    if (r.pos - tocStart > MAX_TOC_BYTES) throw corrupt("TOC troppo grande");
    return { version, compression, entries };
  } finally {
    await fh.close();
  }
}

/**
 * Interpreta `COPY public.<ident> (<ident>, ...) FROM stdin;` solo come dato.
 * Qualunque altra forma e' corrotta.
 */
export function parseCopyStmt(stmt: string): { table: string; columns: string[] } {
  let i = 0;
  const lit = (s: string) => {
    if (!stmt.startsWith(s, i)) throw corrupt("copyStmt inatteso");
    i += s.length;
  };
  const ident = (): string => {
    if (stmt[i] === '"') {
      i++;
      let out = "";
      for (;;) {
        if (i >= stmt.length) throw corrupt("identificatore non chiuso");
        const c = stmt[i++];
        if (c === '"') {
          if (stmt[i] === '"') {
            out += '"';
            i++;
          } else break;
        } else out += c;
      }
      if (out.length === 0) throw corrupt("identificatore vuoto");
      return out;
    }
    const m = /^[A-Za-z_][A-Za-z0-9_$]*/.exec(stmt.slice(i));
    if (!m) throw corrupt("identificatore non valido");
    i += m[0].length;
    return m[0];
  };
  lit("COPY public.");
  const table = ident();
  lit(" (");
  const columns = [ident()];
  while (stmt.startsWith(", ", i)) {
    i += 2;
    columns.push(ident());
  }
  lit(") FROM stdin;");
  if (!/^\s*$/.test(stmt.slice(i))) throw corrupt("testo dopo il copyStmt");
  return { table, columns };
}

/** Le voci TABLE DATA dello schema public, con tabella e colonne ricavate come dato. */
export function tableDataEntries(toc: DumpToc): DumpTable[] {
  const out: DumpTable[] = [];
  for (const entry of toc.entries) {
    if (entry.desc !== "TABLE DATA" || entry.namespace !== "public") continue;
    if (entry.copyStmt === null) throw corrupt("voce TABLE DATA senza copyStmt");
    const { table, columns } = parseCopyStmt(entry.copyStmt);
    out.push({ entry, table, columns });
  }
  return out;
}

/** Blocchi di dati grezzi (compressi) di una voce, partendo dal suo offset. */
async function* rawChunks(path: string, entry: DumpEntry): AsyncGenerator<Buffer> {
  if (entry.dataState !== "set" || entry.offset === null) {
    throw corrupt("il dump non ha gli offset dei dati (scritto su pipe): non supportato");
  }
  const fh = await open(path, "r");
  try {
    const { size } = await fh.stat();
    // intSize e offSize si ricavano rileggendo l'intestazione
    const r = new FileReader(fh, size);
    await readHeader(r);
    r.pos = entry.offset;
    if ((await r.byte()) !== BLK_DATA) throw corrupt("blocco dati atteso");
    if ((await r.int()) !== entry.dumpId) throw corrupt("blocco dati di un'altra voce");
    for (;;) {
      const len = await r.int();
      if (len === 0) return;
      if (len < 0) throw corrupt("blocco di lunghezza negativa");
      yield Buffer.from(await r.bytes(len, MAX_CHUNK));
    }
  } finally {
    await fh.close();
  }
}

/** Il terminatore a capo-punto che pg_dump scrive in coda ai dati COPY non fa parte delle righe. */
function stripTerminator(tail: Buffer): Buffer {
  const s = tail.toString("latin1");
  const m = /(^|\n)\\\.\n*$/.exec(s);
  return m ? tail.subarray(0, m.index + m[1].length) : tail;
}

/**
 * Testo COPY (formato text) grezzo e decompresso di una voce. Se i byte
 * decompressi superano `maxBytes` il flusso fallisce con "archive-too-large".
 */
export function streamTableData(
  path: string,
  toc: DumpToc,
  entry: DumpEntry,
  opts: { maxBytes: number },
): Readable {
  async function* decoded(): AsyncGenerator<Buffer> {
    if (toc.compression === "none") {
      yield* rawChunks(path, entry);
      return;
    }
    const inflate = createInflate();
    let fed = 0;
    async function* counted(): AsyncGenerator<Buffer> {
      for await (const c of rawChunks(path, entry)) {
        fed += c.length;
        yield c;
      }
    }
    const feed = pipeline(Readable.from(counted(), { objectMode: false }), inflate);
    feed.catch(() => undefined);
    try {
      for await (const c of inflate) yield c as Buffer;
      await feed;
      // byte in coda dopo la fine dello stream zlib: dump alterato
      if (inflate.bytesWritten !== fed) throw corrupt("dati in eccesso dopo lo stream compresso");
    } catch (e) {
      if (e instanceof ImportError) throw e;
      throw corrupt("dati compressi non validi");
    } finally {
      inflate.destroy();
    }
  }
  async function* body(): AsyncGenerator<Buffer> {
    let total = 0;
    let pending: Buffer = Buffer.alloc(0);
    for await (const c of decoded()) {
      total += c.length;
      if (total > opts.maxBytes) {
        throw new ImportError("archive-too-large", "I dati decompressi superano il limite consentito");
      }
      pending = pending.length ? Buffer.concat([pending, c]) : c;
      if (pending.length > 16) {
        yield pending.subarray(0, pending.length - 16);
        pending = pending.subarray(pending.length - 16);
      }
    }
    const rest = stripTerminator(pending);
    if (rest.length) yield rest;
  }
  return Readable.from(body(), { objectMode: false });
}
