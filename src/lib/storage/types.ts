/**
 * Astrazione dello storage allegati (feature 18). createStorageProvider() oggi
 * restituisce il provider su disco (local.ts) se e' impostata HUB_FILES_DIR,
 * altrimenti S3StorageProvider (S3-compatible).
 */

import type { Readable } from "node:stream";
import type { MultipartPart, PresignedPart } from "./multipart";

/**
 * Dove vive un file: finisce in `storageBackend` delle righe che lo
 * referenziano (Attachment, QuotePdf). Colonna di testo libero, quindi un
 * valore nuovo non richiede migration.
 */
export type StorageBackend = "s3" | "local";

export interface StorageProvider {
  readonly backend: StorageBackend;
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  /**
   * Come `put` ma da un flusso, senza tenere il file intero in memoria
   * (esportazione dell'azienda). S3: caricamento multipart.
   */
  putStream(key: string, body: Readable, contentType: string): Promise<void>;
  /** Come `get` ma come flusso. `NotFoundError` se la chiave non c'e'. */
  getStream(key: string): Promise<Readable>;
  delete(key: string): Promise<void>;
  /**
   * Tutte le chiavi sotto `prefix`, paginando. Il prefisso e' uno dei due
   * ammessi (`org/<id>/`, `platform/erasures/`), altrimenti lancia.
   */
  listKeys(prefix: string): AsyncIterable<string>;
  /**
   * Cancella le chiavi date. Idempotente: una chiave assente non e' un errore.
   * Se lo storage riporta un errore per qualche chiave, lancia dopo averle
   * provate tutte.
   */
  deleteMany(keys: string[]): Promise<{ deleted: number }>;
  getUrl(key: string): string | null;
  /**
   * Link temporaneo di sola lettura per scaricare `key` direttamente dallo
   * storage, con il nome che il browser dara' al file. Solo S3: lo storage
   * locale non ha link e lancia.
   */
  presignGet(key: string, seconds: number, fileName: string): Promise<string>;
  /** Apre un caricamento a parti (importazione cloud). */
  createMultipart(key: string, contentType: string): Promise<{ uploadId: string }>;
  /** Link firmato per una parte; null sul disco, dove le parti passano dal server. */
  presignPart(
    key: string,
    uploadId: string,
    partNumber: number,
    seconds: number,
    /** Byte esatti della parte: S3 firma il Content-Length e rifiuta ogni altra dimensione. */
    contentLength?: number,
  ): Promise<PresignedPart | null>;
  /** Chiude il caricamento. Le parti devono essere numerate da 1, senza buchi ne' doppioni. */
  completeMultipart(key: string, uploadId: string, parts: MultipartPart[]): Promise<{ size: number }>;
  /** Annulla il caricamento. Idempotente: un upload gia' assente non e' un errore. */
  abortMultipart(key: string, uploadId: string): Promise<void>;
}
