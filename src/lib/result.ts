import type { AppErrorCode, ErrorDetails } from "@/lib/errors";
import { isAppError } from "@/lib/errors";

/**
 * Tipo di ritorno delle Server Action.
 *
 * Le Server Action orchestrano (validano, controllano permessi, chiamano il
 * service) e restituiscono un risultato tipizzato — niente eccezioni che
 * sfuggono al client.
 */
export type Result<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: { code: AppErrorCode; message: string; details?: ErrorDetails };
    };

export function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

export function fail(
  code: AppErrorCode,
  message: string,
  details?: ErrorDetails,
): Result<never> {
  return { ok: false, error: { code, message, details } };
}

/**
 * Converte un errore (tipicamente lanciato da un service) in un Result di
 * fallimento. Gli AppError mantengono codice e messaggio; gli altri diventano
 * INTERNAL_ERROR senza esporre dettagli interni.
 */
export function failFrom(error: unknown): Result<never> {
  if (isAppError(error)) {
    return fail(error.code, error.message, error.details);
  }
  return fail("INTERNAL_ERROR", "Errore interno");
}
