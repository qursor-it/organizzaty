import { ZodError } from "zod";

import { formatBytesReadable } from "@/lib/format-size";

/**
 * Errori applicativi tipizzati.
 *
 * Ogni layer (service, repository, permessi) lancia questi errori; i Route
 * Handler li traducono nell'envelope di errore standard (vedi src/lib/api.ts).
 * Non esporre mai stack trace al chiamante.
 */

export type AppErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "GONE"
  | "TOO_MANY_REQUESTS"
  | "ORGANIZATION_LOCKED"
  | "ORGANIZATION_SUSPENDED"
  | "ORGANIZATION_DELETING"
  | "ORGANIZATION_IMPORTING"
  | "INVALID_STATE_TRANSITION"
  | "STORAGE_UNAVAILABLE"
  | "STORAGE_LIMIT_EXCEEDED"
  | "USER_LIMIT_EXCEEDED"
  | "INTERNAL_ERROR";

export type ErrorDetails = Record<string, unknown>;

export abstract class AppError extends Error {
  abstract readonly code: AppErrorCode;
  abstract readonly httpStatus: number;
  readonly details?: ErrorDetails;

  constructor(message: string, details?: ErrorDetails) {
    super(message);
    this.name = new.target.name;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  readonly code = "VALIDATION_ERROR" as const;
  readonly httpStatus = 400;

  constructor(message = "Input non valido", details?: ErrorDetails) {
    super(message, details);
  }
}

export class UnauthorizedError extends AppError {
  readonly code = "UNAUTHORIZED" as const;
  readonly httpStatus = 401;

  constructor(message = "Autenticazione richiesta", details?: ErrorDetails) {
    super(message, details);
  }
}

export class PermissionDeniedError extends AppError {
  readonly code = "FORBIDDEN" as const;
  readonly httpStatus = 403;

  constructor(message = "Permesso negato", details?: ErrorDetails) {
    super(message, details);
  }
}

export class NotFoundError extends AppError {
  readonly code = "NOT_FOUND" as const;
  readonly httpStatus = 404;

  constructor(message = "Risorsa non trovata", details?: ErrorDetails) {
    super(message, details);
  }
}

export class ConflictError extends AppError {
  readonly code = "CONFLICT" as const;
  readonly httpStatus = 409;

  constructor(message = "Conflitto", details?: ErrorDetails) {
    super(message, details);
  }
}

/** La sessione di supporto e' in sola lettura: ogni scrittura si rifiuta prima di arrivare al database. */
export class SupportReadOnlyError extends ConflictError {
  constructor() {
    super("Sei in modalità supporto: sola lettura");
  }
}

/** La risorsa c'era ed e' scaduta (es. un archivio esportato oltre i suoi giorni di vita): 410. */
export class GoneError extends AppError {
  readonly code = "GONE" as const;
  readonly httpStatus = 410;

  constructor(message = "Risorsa scaduta", details?: ErrorDetails) {
    super(message, details);
  }
}

/**
 * Troppe richieste in poco tempo (rate limit di un'operazione del dominio, es. gli inviti): 429.
 * Le rotte API hanno la loro risposta con `Retry-After` (`jsonTooManyRequests`); questo serve ai
 * service, che non conoscono la risposta HTTP. `retryAfterMs` sta nei `details`.
 */
export class RateLimitedError extends AppError {
  readonly code = "TOO_MANY_REQUESTS" as const;
  readonly httpStatus = 429;

  constructor(message = "Troppe richieste: riprova tra qualche minuto.", retryAfterMs?: number) {
    super(message, retryAfterMs === undefined ? undefined : { retryAfterMs });
  }
}

export class InvalidStateTransitionError extends AppError {
  readonly code = "INVALID_STATE_TRANSITION" as const;
  readonly httpStatus = 409;

  constructor(message = "Transizione di stato non valida", details?: ErrorDetails) {
    super(message, details);
  }
}

/**
 * L'archivio dei file (S3) non è configurato, non risponde o non accetta la scrittura.
 * È un guasto del servizio, non della richiesta: 503, con un messaggio che
 * dice cosa succede, invece del 500 generico. `cause` tiene l'errore
 * originale per i log del server; al chiamante arriva solo il messaggio.
 */
export class StorageUnavailableError extends AppError {
  readonly code = "STORAGE_UNAVAILABLE" as const;
  readonly httpStatus = 503;

  constructor(
    message = "Archivio dei file non raggiungibile: riprova tra poco.",
    options?: { cause?: unknown },
  ) {
    super(message);
    this.cause = options?.cause;
  }
}

export type BlockedOrganizationState = "locked" | "suspended" | "deleting";

export const BLOCKED_MESSAGES: Record<BlockedOrganizationState, string> = {
  locked: "La prova è finita: scegli un piano o esporta i dati",
  suspended: "L'azienda è sospesa: contatta l'assistenza",
  deleting: "L'azienda è in cancellazione",
};

/**
 * L'azienda non può più scrivere (e, dalle rotte, nemmeno leggere): prova finita o periodo
 * scaduto (`locked`, 402), sospesa (`suspended`) o in cancellazione (`deleting`), 403 perché
 * non è una questione di pagamento. `details` porta lo stato e dal quando, per la pagina di blocco.
 */
export class OrganizationLockedError extends AppError {
  readonly code: "ORGANIZATION_LOCKED" | "ORGANIZATION_SUSPENDED" | "ORGANIZATION_DELETING";
  readonly httpStatus: 402 | 403;
  readonly state: BlockedOrganizationState;
  readonly lockedSince: Date | null;

  constructor(state: BlockedOrganizationState, lockedSince: Date | null) {
    super(BLOCKED_MESSAGES[state], { state, lockedSince: lockedSince ? lockedSince.toISOString() : null });
    this.state = state;
    this.lockedSince = lockedSince;
    this.code =
      state === "locked" ? "ORGANIZATION_LOCKED" : state === "suspended" ? "ORGANIZATION_SUSPENDED" : "ORGANIZATION_DELETING";
    this.httpStatus = state === "locked" ? 402 : 403;
  }
}

/**
 * Un'importazione dei dati è in corso (409): l'azienda è in sola lettura finché non finisce.
 * Solo le scritture dell'importazione stessa (`withWriteExemption("import", ...)`) passano.
 */
export class OrganizationImportingError extends AppError {
  readonly code = "ORGANIZATION_IMPORTING" as const;
  readonly httpStatus = 409;

  constructor() {
    super("Importazione in corso: l'azienda è in sola lettura finché non finisce");
  }
}

/**
 * Lo spazio dell'azienda e' finito (413). Si lancia prima di scrivere sullo storage, per i soli
 * caricamenti scelti dall'utente. `audience` "external" e' per chi carica da un link pubblico:
 * non deve sapere quanto spazio ha l'azienda, solo a chi rivolgersi.
 */
export class StorageLimitError extends AppError {
  readonly code = "STORAGE_LIMIT_EXCEEDED" as const;
  readonly httpStatus = 413;

  constructor(usedBytes: number, limitBytes: number, incomingBytes: number, audience: "member" | "external" = "member") {
    super(
      audience === "external"
        ? "Lo spazio dell'azienda è esaurito, avvisa chi ti ha inviato il link."
        : `Hai usato ${formatBytesReadable(usedBytes)} di ${formatBytesReadable(limitBytes)}: libera spazio o chiedi più spazio.`,
      audience === "external" ? {} : { usedBytes, limitBytes, incomingBytes },
    );
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

/**
 * Messaggio sicuro da mostrare all'utente: per gli AppError il messaggio è
 * pensato per essere esposto; per gli altri si usa un testo generico (niente
 * stack trace o dettagli interni).
 */
export function messageFromError(error: unknown): string {
  if (isAppError(error)) return error.message;
  // Errori di validazione Zod: mostra il primo problema in modo leggibile,
  // così la causa reale non resta nascosta dietro un messaggio generico.
  if (error instanceof ZodError) {
    const first = error.issues[0];
    if (first) {
      const field = first.path.join(".");
      return field ? `${field}: ${first.message}` : first.message;
    }
    return "Input non valido";
  }
  return "Si è verificato un errore imprevisto";
}

/**
 * Limite di utenti della fascia (o dell'override) raggiunto: rifiuta un nuovo utente o la
 * riattivazione di uno disattivato. 409 perche' lo stato dell'azienda (posti pieni) confligge con
 * la richiesta, e si risolve cambiando quello stato (disattivare qualcuno o chiedere piu' posti).
 */
export class UserLimitError extends AppError {
  readonly code = "USER_LIMIT_EXCEEDED" as const;
  readonly httpStatus = 409;

  constructor(limit: number) {
    super(
      `Hai raggiunto il limite di ${limit} ${limit === 1 ? "utente" : "utenti"} della tua fascia: disattiva un utente o chiedi più posti.`,
      { limit },
    );
  }
}
