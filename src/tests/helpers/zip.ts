import { createHash } from "node:crypto";
import yauzl from "yauzl";

export type ZipEntryInfo = {
  name: string;
  /** 0 = `Stored`. */
  method: number;
  size: number;
  sha256: string;
  /** Data DOS come la legge yauzl (ora locale). */
  mtime: Date;
};

/** Le voci di uno zip nell'ordine in cui compaiono, con dimensione e sha256 del contenuto (lettura a flusso). */
export function readZip(file: string): Promise<ZipEntryInfo[]> {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error);
      const out: ZipEntryInfo[] = [];
      zip.on("error", reject);
      zip.on("end", () => resolve(out));
      zip.on("entry", (entry: yauzl.Entry) => {
        const info = {
          name: entry.fileName,
          method: entry.compressionMethod,
          size: entry.uncompressedSize,
          mtime: entry.getLastModDate(),
        };
        if (entry.fileName.endsWith("/")) {
          out.push({ ...info, sha256: "" });
          return zip.readEntry();
        }
        zip.openReadStream(entry, (err, stream) => {
          if (err) return reject(err);
          const hash = createHash("sha256");
          stream.on("data", (chunk: Buffer) => hash.update(chunk));
          stream.on("error", reject);
          stream.on("end", () => {
            out.push({ ...info, sha256: hash.digest("hex") });
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

/** Il contenuto di una voce, come testo (per `manifest.json`). */
export function readZipText(file: string, name: string): Promise<string> {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error);
      zip.on("error", reject);
      zip.on("end", () => reject(new Error(`Voce ${name} non trovata`)));
      zip.on("entry", (entry: yauzl.Entry) => {
        if (entry.fileName !== name) return zip.readEntry();
        zip.openReadStream(entry, (err, stream) => {
          if (err) return reject(err);
          const chunks: Buffer[] = [];
          stream.on("data", (c: Buffer) => chunks.push(c));
          stream.on("error", reject);
          stream.on("end", () => {
            zip.close();
            resolve(Buffer.concat(chunks).toString("utf8"));
          });
        });
      });
      zip.readEntry();
    });
  });
}
