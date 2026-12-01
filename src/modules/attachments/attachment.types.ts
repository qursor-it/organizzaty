import type { z } from "zod";
import type { Attachment } from "@/generated/prisma/client";
import type {
  attachmentEntityTypeSchema,
  listFilesQuerySchema,
  mimeGroupSchema,
  moveFileSchema,
  renameFileSchema,
  uploadDirectFileSchema,
  uploadMetaSchema,
} from "./attachment.schema";

export type AttachmentEntityType = z.infer<typeof attachmentEntityTypeSchema>;
export type UploadMeta = z.infer<typeof uploadMetaSchema>;
export type MimeGroup = z.infer<typeof mimeGroupSchema>;
export type ListFilesQuery = z.infer<typeof listFilesQuerySchema>;
export type FileSort = ListFilesQuery["sort"];
export type UploadDirectFileInput = z.infer<typeof uploadDirectFileSchema>;
export type MoveFileInput = z.infer<typeof moveFileSchema>;
export type RenameFileInput = z.infer<typeof renameFileSchema>;

export type AttachmentRecord = Attachment;

export interface PaginatedAttachments {
  items: AttachmentRecord[];
  total: number;
  page: number;
  pageSize: number;
}

/** Byte + numero di file di un raggruppamento (categoria, cliente, PDF preventivi). */
export interface StorageBucket {
  bytes: number;
  count: number;
}

/** Spazio occupato per cliente, ordinato per byte decrescenti. */
export interface ClientStorageBucket extends StorageBucket {
  clientId: string;
}

/**
 * Riepilogo dello spazio occupato (card "Utilizzo storage"). `totalBytes` e
 * `fileCount` sono il totale complessivo — PDF dei preventivi inclusi, che
 * restano dettagliati a parte in `quotePdf` perché non sono righe Attachment.
 */
export interface StorageUsage {
  totalBytes: number;
  fileCount: number;
  /** Byte/file per categoria: un tipo di entità o "direct" (caricamenti diretti). */
  byCategory: Record<string, StorageBucket>;
  /** Primi 5 clienti per spazio occupato. */
  byClient: ClientStorageBucket[];
  quotePdf: StorageBucket;
  /** Limite di spazio dell'azienda (fascia o override), null se senza limite. */
  quotaBytes: number | null;
}

/**
 * Contenuto binario di un file in upload, separato dai metadati validati con
 * Zod (che arrivano da form/API e passano dallo schema, mentre i byte no).
 */
export interface DirectFilePayload {
  fileName: string;
  mimeType: string;
  size: number;
  data: Buffer;
}

export interface UploadAttachmentInput {
  entityType: string;
  entityId: string;
  fileName: string;
  mimeType: string;
  size: number;
  data: Buffer;
  /**
   * Cliente a cui associare il file per l'organizzazione in cartelle. Se omesso
   * e `entityType === "client"`, viene derivato da `entityId`. Quando assente,
   * il file è raggruppato per tipo invece che per cliente.
   */
  clientId?: string;
}
