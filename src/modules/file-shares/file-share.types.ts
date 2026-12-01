import type { z } from "zod";
import type { FileShare, FileShareType } from "@/generated/prisma/client";
import type { FileShareListItem } from "./file-share.repository";
import type {
  assignSubmissionSchema,
  changeSharePasswordSchema,
  createShareSchema,
  createSubmissionSchema,
  listSharesQuerySchema,
  listSubmissionsQuerySchema,
  unlockShareSchema,
  updateShareSchema,
} from "./file-share.schema";

/**
 * Tipi del modulo condivisioni file: quelli derivabili dagli schema e da
 * Prisma, più le viste che il service compone — le righe della console, quelle
 * dell'inbox "Ricevuti" e la shape pubblica del link /s/<token>, ciascuna con
 * la sua whitelist di campi (in fondo al file).
 */

export type { FileShare, FileShareSubmission, FileShareType } from "@/generated/prisma/client";

export type CreateShareInput = z.infer<typeof createShareSchema>;
export type UpdateShareInput = z.infer<typeof updateShareSchema>;
export type ChangeSharePasswordInput = z.infer<typeof changeSharePasswordSchema>;
export type ListSharesQuery = z.infer<typeof listSharesQuerySchema>;
export type ListSubmissionsQuery = z.infer<typeof listSubmissionsQuerySchema>;
export type UnlockShareInput = z.infer<typeof unlockShareSchema>;
export type CreateSubmissionInput = z.infer<typeof createSubmissionSchema>;
export type AssignSubmissionInput = z.infer<typeof assignSubmissionSchema>;

/**
 * Riga di condivisione come la restituisce il SERVICE: la riga Prisma meno
 * `passwordHash`. L'omissione sta nel tipo, non nella disciplina di chi chiama:
 * l'hash non deve uscire dal modulo, e con un `Omit` il typecheck lo impedisce
 * invece di affidarlo alla memoria del prossimo che tocca il file.
 */
export type FileShareRecord = Omit<FileShare, "passwordHash">;

/** Riga della lista console (share + conteggio invii), senza l'hash. */
export type FileShareListRow = Omit<FileShareListItem, "passwordHash">;

/**
 * File di una condivisione visto dalla console: i soli campi che servono a
 * elencarlo e a offrirne il download. Niente `storageKey`/`storageBackend` —
 * la posizione fisica del byte non riguarda la UI.
 */
export interface FileShareFile {
  id: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  createdAt: Date;
}

/**
 * Dettaglio di una condivisione: la riga più i suoi file (righe Attachment con
 * `entityType: "file_share"`) e il numero di invii ricevuti — gli stessi che
 * conta il badge della lista (completati e non cestinati).
 */
export interface FileShareWithFiles extends FileShareRecord {
  files: FileShareFile[];
  submissionCount: number;
}

/**
 * Pagina della lista console. Il repository ritorna `{ items, total }`;
 * `page`/`pageSize` li rimette il service, così la shape è quella dei service
 * fratelli (PaginatedClients, PaginatedProposals...).
 */
export interface PaginatedShares {
  items: FileShareListRow[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * File arrivato con un invio esterno. Stessi campi di `FileShareFile` meno
 * `createdAt`: nell'inbox la data che conta è quella dell'invio, non quella
 * della singola riga Attachment.
 */
export interface SubmissionFile {
  id: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
}

/**
 * La condivisione da cui è arrivato un invio, ridotta ai campi che servono a
 * mostrarne il contesto: è la proiezione che il repository innesta già nelle
 * righe dell'inbox, e che tiene `passwordHash` e `publicToken` fuori dalla
 * vista (`findSubmissionById` restituisce invece la share INTERA).
 */
export interface SubmissionShare {
  id: string;
  title: string;
  type: FileShareType;
  clientId: string | null;
}

/**
 * Riga dell'inbox "Ricevuti": l'invio con i file già risolti e il nome del
 * cliente quando è assegnato. `attachmentIds` non esce (lo sostituiscono i
 * `files`) e nemmeno `deletedAt`: sono dettagli interni.
 */
export interface SubmissionWithFiles {
  id: string;
  shareId: string;
  uploaderName: string;
  message: string | null;
  clientId: string | null;
  /** Assente se l'invio non è assegnato (o se il cliente non esiste più). */
  clientName?: string;
  completedAt: Date | null;
  reviewedAt: Date | null;
  reviewedById: string | null;
  createdAt: Date;
  share: SubmissionShare;
  files: SubmissionFile[];
}

/** Pagina dell'inbox, stessa shape di `PaginatedShares`. */
export interface PaginatedSubmissions {
  items: SubmissionWithFiles[];
  total: number;
  page: number;
  pageSize: number;
}

// --- Viste pubbliche (pagina /s/<token>) ---

/**
 * Stato del link per chi lo apre da fuori. "revoked" e "expired" non sono
 * errori: la pagina pubblica deve poterli mostrare come Esito, e per farlo
 * `getPublicShare` deve restituirli invece di lanciare.
 */
export type PublicShareState = "ok" | "revoked" | "expired";

/**
 * Ciò che un esterno può sapere di una condivisione PRIMA di sbloccarla: il
 * minimo per capire dove è capitato. Whitelist volutamente corta — niente
 * lista file (si vede solo dopo la password), niente cliente né suo nome,
 * niente token o date interne.
 */
export interface PublicShareView {
  title: string;
  description: string | null;
  type: FileShareType;
  state: PublicShareState;
}

/**
 * File scaricabile dal link pubblico: i 4 campi che servono a elencarlo e a
 * offrirne il download. `storageKey` non attraversa mai questo confine.
 */
export interface PublicShareFile {
  id: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
}

/**
 * Prova che il chiamante ha sbloccato QUESTA share con la password che vale
 * ADESSO: è il payload del cookie firmato (`ShareAccessPayload`) meno `exp`,
 * che il cookie verifica da sé.
 *
 * I due campi viaggiano insieme di proposito: `shareId` da solo direbbe
 * "qualcuno ha sbloccato questa share", non "con la password corrente" — e un
 * cookie emesso prima di un cambio password resterebbe valido fino alla sua
 * scadenza naturale. Essendo un parametro OBBLIGATORIO delle funzioni
 * post-sblocco, la ri-validazione non si può dimenticare.
 */
export interface ShareAccess {
  shareId: string;
  /** `FileShare.passwordUpdatedAt` in epoch ms, come nel cookie. */
  pw: number;
}
