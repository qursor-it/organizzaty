import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Readable } from "node:stream";
import { NotFoundError, StorageUnavailableError } from "@/lib/errors";
import { MAX_PARTS, sortAndValidateParts, type MultipartPart, type PresignedPart } from "./multipart";
import { assertAllowedPrefix } from "./prefix";
import type { StorageProvider } from "./types";

export interface S3ProviderConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl?: string | null;
  forcePathStyle?: boolean;
}

export class S3StorageProvider implements StorageProvider {
  readonly backend = "s3" as const;
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly publicBaseUrl: string | null;

  constructor(config: S3ProviderConfig) {
    this.bucket = config.bucket;
    if (!this.bucket) throw new Error("Bucket non configurato");
    this.publicBaseUrl = config.publicBaseUrl ?? null;

    this.client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      forcePathStyle: config.forcePathStyle ?? false,
      // Senza timeout (default 0) uno storage appeso teneva ferma all'infinito
      // la server action che carica o legge un file. `socketTimeout` scatta
      // sull'inattività, non sulla durata: un upload grande che sta ancora
      // trasferendo non viene interrotto.
      requestHandler: { connectionTimeout: 5_000, socketTimeout: 30_000 },
    });
  }

  async put(key: string, data: Buffer, contentType: string): Promise<void> {
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: data,
          ContentType: contentType,
        }),
      );
    } catch (error) {
      throw unavailable("put", error);
    }
  }

  /** Multipart (`Upload`): il flusso non si bufferizza per intero. */
  async putStream(key: string, body: Readable, contentType: string): Promise<void> {
    try {
      await new Upload({
        client: this.client,
        params: { Bucket: this.bucket, Key: key, Body: body, ContentType: contentType },
      }).done();
    } catch (error) {
      throw unavailable("putStream", error);
    }
  }

  async getStream(key: string): Promise<Readable> {
    try {
      const res = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!(res.Body instanceof Readable)) throw new NotFoundError("File non trovato");
      return res.Body;
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      const code =
        (error as { Code?: string }).Code ??
        (error as { name?: string }).name;
      if (code === "NoSuchKey" || code === "NotFound") {
        throw new NotFoundError("File non trovato");
      }
      throw unavailable("getStream", error);
    }
  }

  async get(key: string): Promise<Buffer> {
    try {
      const res = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      const bytes = await res.Body?.transformToByteArray();
      if (!bytes) throw new NotFoundError("File non trovato");
      return Buffer.from(bytes);
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      const code =
        (error as { Code?: string }).Code ??
        (error as { name?: string }).name;
      if (code === "NoSuchKey" || code === "NotFound") {
        throw new NotFoundError("File non trovato");
      }
      throw unavailable("get", error);
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
      );
    } catch (error) {
      throw unavailable("delete", error);
    }
  }

  /** `ListObjectsV2` paginato col token di continuazione. */
  async *listKeys(prefix: string): AsyncIterable<string> {
    assertAllowedPrefix(prefix);
    let token: string | undefined;
    do {
      let page;
      try {
        page = await this.client.send(
          new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
        );
      } catch (error) {
        throw unavailable("listKeys", error);
      }
      for (const object of page.Contents ?? []) if (object.Key) yield object.Key;
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  }

  /**
   * `DeleteObjects` a blocchi da 1000, in modalita' quieta (riporta solo gli
   * errori). Una chiave mancante non e' un errore su S3; un errore per chiave
   * fa lanciare alla fine, dopo aver provato tutti i blocchi.
   */
  async deleteMany(keys: string[]): Promise<{ deleted: number }> {
    let deleted = 0;
    const failed: string[] = [];
    for (let i = 0; i < keys.length; i += 1000) {
      const chunk = keys.slice(i, i + 1000);
      try {
        const res = await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            Delete: { Objects: chunk.map((Key) => ({ Key })), Quiet: true },
          }),
        );
        const errors = (res.Errors ?? []).filter((e) => e.Code !== "NoSuchKey");
        failed.push(...errors.map((e) => `${e.Key ?? "?"}: ${e.Code ?? "errore"}`));
        deleted += chunk.length - (res.Errors ?? []).length;
      } catch (error) {
        throw unavailable("deleteMany", error);
      }
    }
    if (failed.length > 0) {
      throw unavailable("deleteMany", new Error(`${failed.length} chiavi non cancellate: ${failed.slice(0, 5).join(", ")}`));
    }
    return { deleted };
  }

  /** Il nome entra in `Content-Disposition` firmato: il link scarica con quel nome. */
  async presignGet(key: string, seconds: number, fileName: string): Promise<string> {
    const safeName = fileName.replace(/[^A-Za-z0-9._-]/g, "_");
    try {
      return await getSignedUrl(
        this.client,
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          ResponseContentDisposition: `attachment; filename="${safeName}"`,
        }),
        { expiresIn: seconds },
      );
    } catch (error) {
      throw unavailable("presignGet", error);
    }
  }

  async createMultipart(key: string, contentType: string): Promise<{ uploadId: string }> {
    try {
      const res = await this.client.send(
        new CreateMultipartUploadCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }),
      );
      if (!res.UploadId) throw new Error("UploadId mancante nella risposta");
      return { uploadId: res.UploadId };
    } catch (error) {
      throw unavailable("createMultipart", error);
    }
  }

  async presignPart(
    key: string,
    uploadId: string,
    partNumber: number,
    seconds: number,
    contentLength?: number,
  ): Promise<PresignedPart | null> {
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_PARTS) {
      throw new Error(`Numero di parte non valido: ${partNumber}`);
    }
    try {
      const url = await getSignedUrl(
        this.client,
        new UploadPartCommand({
          Bucket: this.bucket,
          Key: key,
          UploadId: uploadId,
          PartNumber: partNumber,
          ...(contentLength !== undefined ? { ContentLength: contentLength } : {}),
        }),
        {
          expiresIn: seconds,
          // Con il Content-Length firmato S3 accetta solo parti di quella dimensione.
          ...(contentLength !== undefined ? { signableHeaders: new Set(["content-length"]) } : {}),
        },
      );
      return { url };
    } catch (error) {
      throw unavailable("presignPart", error);
    }
  }

  /** Ordina le parti per numero, rifiuta doppioni e buchi, poi legge la dimensione finale. */
  async completeMultipart(
    key: string,
    uploadId: string,
    parts: MultipartPart[],
  ): Promise<{ size: number }> {
    const sorted = sortAndValidateParts(parts);
    try {
      await this.client.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: { Parts: sorted.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })) },
        }),
      );
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: head.ContentLength ?? 0 };
    } catch (error) {
      throw unavailable("completeMultipart", error);
    }
  }

  async abortMultipart(key: string, uploadId: string): Promise<void> {
    try {
      await this.client.send(
        new AbortMultipartUploadCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId }),
      );
    } catch (error) {
      const code = (error as { Code?: string }).Code ?? (error as { name?: string }).name;
      if (code === "NoSuchUpload") return;
      throw unavailable("abortMultipart", error);
    }
  }

  getUrl(key: string): string | null {
    return this.publicBaseUrl
      ? `${this.publicBaseUrl.replace(/\/$/, "")}/${key}`
      : null;
  }
}

/**
 * Bucket che non risponde, credenziali rifiutate, timeout: per chi chiede è
 * un archivio non disponibile (503). L'errore dell'SDK va nei log.
 */
function unavailable(operation: string, error: unknown): StorageUnavailableError {
  console.error(`[s3] ${operation} fallita:`, error);
  return new StorageUnavailableError(undefined, { cause: error });
}
