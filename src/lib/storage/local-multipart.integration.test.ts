import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ValidationError } from "@/lib/errors";
import { LocalFileStorageProvider } from "./local";
import { MAX_PART_BYTES } from "./multipart";

const KEY = "org/o1/import/archivio.zip";
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

describe("LocalFileStorageProvider: caricamento a parti", () => {
  let root: string;
  let provider: LocalFileStorageProvider;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "multipart-"));
    provider = new LocalFileStorageProvider(root);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("createMultipart crea la cartella delle parti", async () => {
    const { uploadId } = await provider.createMultipart(KEY, "application/zip");
    expect((await stat(path.join(root, ".multipart", uploadId))).isDirectory()).toBe(true);
  });

  it("uploadPart restituisce lo sha256 e completeMultipart concatena in ordine", async () => {
    const { uploadId } = await provider.createMultipart(KEY, "application/zip");
    const p1 = Buffer.from("prima-");
    const p2 = Buffer.from("seconda");
    const e2 = await provider.uploadPart(KEY, uploadId, 2, Readable.from([p2]));
    const e1 = await provider.uploadPart(KEY, uploadId, 1, Readable.from([p1]));
    expect(e1.etag).toBe(sha(p1));
    const res = await provider.completeMultipart(KEY, uploadId, [
      { partNumber: 2, etag: e2.etag },
      { partNumber: 1, etag: e1.etag },
    ]);
    expect(res.size).toBe(p1.length + p2.length);
    expect((await provider.get(KEY)).toString()).toBe("prima-seconda");
    await expect(stat(path.join(root, ".multipart", uploadId))).rejects.toThrow();
    expect((await readdir(path.dirname(path.join(root, ...KEY.split("/"))))).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });

  it("completeMultipart rifiuta un etag sbagliato senza creare il file", async () => {
    const { uploadId } = await provider.createMultipart(KEY, "application/zip");
    await provider.uploadPart(KEY, uploadId, 1, Readable.from([Buffer.from("x")]));
    await expect(provider.completeMultipart(KEY, uploadId, [{ partNumber: 1, etag: "sbagliato" }])).rejects.toThrow();
    await expect(provider.get(KEY)).rejects.toThrow();
  });

  it("completeMultipart rifiuta buchi e doppioni", async () => {
    const { uploadId } = await provider.createMultipart(KEY, "application/zip");
    await expect(
      provider.completeMultipart(KEY, uploadId, [{ partNumber: 1, etag: "a" }, { partNumber: 3, etag: "b" }]),
    ).rejects.toThrow();
    await expect(
      provider.completeMultipart(KEY, uploadId, [{ partNumber: 1, etag: "a" }, { partNumber: 1, etag: "b" }]),
    ).rejects.toThrow();
  });

  it("abortMultipart cancella la cartella e non fallisce se manca", async () => {
    const { uploadId } = await provider.createMultipart(KEY, "application/zip");
    await provider.uploadPart(KEY, uploadId, 1, Readable.from([Buffer.from("x")]));
    await provider.abortMultipart(KEY, uploadId);
    await expect(stat(path.join(root, ".multipart", uploadId))).rejects.toThrow();
    await expect(provider.abortMultipart(KEY, uploadId)).resolves.toBeUndefined();
  });

  it("listKeys non vede .multipart", async () => {
    const { uploadId } = await provider.createMultipart(KEY, "application/zip");
    await provider.uploadPart(KEY, uploadId, 1, Readable.from([Buffer.from("x")]));
    await provider.put("org/o1/a.txt", Buffer.from("a"));
    const keys: string[] = [];
    for await (const k of provider.listKeys("org/o1/")) keys.push(k);
    expect(keys).toEqual(["org/o1/a.txt"]);
  });

  it("rifiuta un uploadId con .. o /", async () => {
    await expect(provider.uploadPart(KEY, "../x", 1, Readable.from([Buffer.from("x")]))).rejects.toThrow();
    await expect(provider.abortMultipart(KEY, "a/b")).rejects.toThrow();
    await expect(provider.completeMultipart(KEY, "..", [{ partNumber: 1, etag: "a" }])).rejects.toThrow();
  });

  it("presignPart ritorna null", async () => {
    expect(await provider.presignPart()).toBeNull();
  });
});

describe("LocalFileStorageProvider: errori del client", () => {
  let root: string;
  let provider: LocalFileStorageProvider;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "multipart-"));
    provider = new LocalFileStorageProvider(root);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("etag sbagliato, parte mancante ed elenco non valido sono ValidationError", async () => {
    const { uploadId } = await provider.createMultipart(KEY, "application/zip");
    await provider.uploadPart(KEY, uploadId, 1, Readable.from([Buffer.from("x")]));
    await expect(provider.completeMultipart(KEY, uploadId, [{ partNumber: 1, etag: "no" }])).rejects.toBeInstanceOf(ValidationError);
    await expect(
      provider.completeMultipart(KEY, uploadId, [{ partNumber: 1, etag: sha(Buffer.from("x")) }, { partNumber: 2, etag: "a" }]),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(provider.completeMultipart(KEY, uploadId, [{ partNumber: 2, etag: "a" }])).rejects.toBeInstanceOf(ValidationError);
  });

  it("uploadPart rifiuta una parte sopra il tetto e non lascia temporanei", async () => {
    const { uploadId } = await provider.createMultipart(KEY, "application/zip");
    const chunk = Buffer.alloc(8 * 1024 * 1024);
    const big = Readable.from((function* () {
      for (let i = 0; i < MAX_PART_BYTES / chunk.length + 1; i++) yield chunk;
    })());
    await expect(provider.uploadPart(KEY, uploadId, 1, big)).rejects.toBeInstanceOf(ValidationError);
    expect(await readdir(path.join(root, ".multipart", uploadId))).toEqual([]);
  });
});
