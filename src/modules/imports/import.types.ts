import { AppError } from "@/lib/errors";

/** Esiti di rifiuto dell'importazione cloud. I task successivi aggiungono i loro codici. */
export type ImportErrorCode =
  | "organization-not-empty"
  | "archive-too-large"
  | "import-active"
  | "cleanup-pending"
  | "size-mismatch"
  | "organization-locked"
  | "not-an-archive"
  | "format-unsupported"
  | "edition-unsupported"
  | "newer-version"
  | "older-than-multi-org"
  | "corrupt"
  | "not-enough-space"
  | "import-unavailable"
  | "archive-exceeds-tier"
  | "ids-already-present"
  | "file-missing"
  | "interrupted";

/** Errore dell'importazione: `code` dice il motivo, il messaggio non contiene mai il contenuto delle righe. */
export class ImportError extends AppError {
  // AppError.code e' il codice HTTP-livello dell'envelope (CONFLICT); il motivo preciso sta in importCode.
  readonly code = "CONFLICT" as const;
  readonly httpStatus = 409;

  constructor(
    readonly importCode: ImportErrorCode,
    message: string,
  ) {
    super(message);
  }
}
