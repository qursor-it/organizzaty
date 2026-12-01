import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createS3Stub } from "../../../e2e/s3-stub";
import { S3StorageProvider } from "./s3";

// Il finto S3 dell'e2e col caricamento a parti, provato con il provider vero.
let stub: Server;
let endpoint: string;
let provider: S3StorageProvider;

beforeAll(async () => {
  stub = createS3Stub();
  await new Promise<void>((resolve) => stub.listen(0, "127.0.0.1", resolve));
  endpoint = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
  provider = new S3StorageProvider({
    endpoint,
    region: "us-east-1",
    bucket: "bucket",
    accessKeyId: "test",
    secretAccessKey: "test",
    forcePathStyle: true,
  });
});

afterAll(async () => {
  await new Promise((resolve) => stub.close(resolve));
});

async function readAll(key: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of await provider.getStream(key)) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

describe("finto S3, caricamento a parti e CORS", () => {
  it("crea, carica due parti, completa e rilegge la concatenazione", async () => {
    const key = "org/x/import/archivio.zip";
    const { uploadId } = await provider.createMultipart(key, "application/zip");
    const bodies = [Buffer.from("prima-parte-"), Buffer.from("seconda-parte")];
    const parts = [];
    for (const [i, body] of bodies.entries()) {
      const presigned = await provider.presignPart(key, uploadId, i + 1, 60);
      const res = await fetch(presigned!.url, {
        method: "PUT",
        body: new Uint8Array(body),
        headers: { Origin: "http://localhost:3000" },
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");
      expect(res.headers.get("access-control-expose-headers")).toBe("ETag");
      const etag = res.headers.get("etag");
      expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
      parts.push({ partNumber: i + 1, etag: etag! });
    }
    const { size } = await provider.completeMultipart(key, uploadId, parts);
    expect(size).toBe(Buffer.concat(bodies).length);
    expect((await readAll(key)).toString()).toBe("prima-parte-seconda-parte");
  });

  it("rifiuta una parte mai caricata", async () => {
    const key = "org/x/import/mancante.zip";
    const { uploadId } = await provider.createMultipart(key, "application/zip");
    await expect(
      provider.completeMultipart(key, uploadId, [{ partNumber: 1, etag: '"abc"' }]),
    ).rejects.toThrow();
  });

  it("abort su un upload sconosciuto non lancia", async () => {
    await expect(provider.abortMultipart("org/x/nessuno.zip", "sconosciuto")).resolves.toBeUndefined();
  });

  it("il preflight espone l'ETag", async () => {
    const res = await fetch(`${endpoint}/bucket/qualsiasi/chiave`, {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:3000", "Access-Control-Request-Method": "PUT" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");
    expect(res.headers.get("access-control-allow-methods")).toBe("GET, PUT, POST, DELETE, HEAD");
    expect(res.headers.get("access-control-allow-headers")).toBe("*");
    expect(res.headers.get("access-control-expose-headers")).toBe("ETag");
  });
});
