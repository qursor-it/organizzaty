import { NextResponse } from "next/server";
import { ZodError } from "zod";
import type { AppErrorCode, ErrorDetails } from "@/lib/errors";
import { isAppError, messageFromError } from "@/lib/errors";

/**
 * Envelope di risposta standard dell'API /api/v1/* (vedi docs/API.md).
 *   Successo singolo: { data }
 *   Successo lista:   { data, pagination }
 *   Errore:           { error: { code, message, details } }
 */

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
}

export function jsonData<T>(data: T, status = 200): NextResponse {
  return NextResponse.json({ data }, { status });
}

export function jsonList<T>(
  data: T[],
  pagination: PaginationMeta,
  status = 200,
): NextResponse {
  return NextResponse.json({ data, pagination }, { status });
}

export function jsonError(
  code: AppErrorCode,
  message: string,
  status: number,
  details?: ErrorDetails,
): NextResponse {
  return NextResponse.json({ error: { code, message, details } }, { status });
}

/**
 * 429 di una politica di ingresso (rate limit), con `Retry-After` in secondi.
 *
 * Sta qui perché `TOO_MANY_REQUESTS` di norma lo decide chi riceve la richiesta,
 * non un service. Fa eccezione `RateLimitedError`, per le operazioni di dominio
 * che hanno un limite proprio (gli inviti). È lo stesso codice e lo stesso
 * envelope che l'API usa già per il login.
 */
export function jsonTooManyRequests(
  message: string,
  retryAfterMs: number,
): NextResponse {
  return NextResponse.json(
    { error: { code: "TOO_MANY_REQUESTS", message, details: {} } },
    {
      status: 429,
      headers: { "Retry-After": String(Math.ceil(retryAfterMs / 1000)) },
    },
  );
}

/**
 * Traduce un errore in risposta API. Gli AppError mantengono codice/stato; un
 * ZodError (validazione Zod non catturata a monte, es. `schema.parse` in un
 * service) diventa VALIDATION_ERROR 400 invece di finire tra gli imprevisti;
 * gli altri diventano INTERNAL_ERROR (loggati lato server, mai esposti).
 */
export function handleApiError(error: unknown): NextResponse {
  if (isAppError(error)) {
    const importCode = (error as { importCode?: unknown }).importCode;
    if (typeof importCode === "string") {
      return NextResponse.json(
        { error: { code: error.code, importCode, message: error.message, details: error.details } },
        { status: error.httpStatus },
      );
    }
    return jsonError(error.code, error.message, error.httpStatus, error.details);
  }
  if (error instanceof ZodError) {
    return jsonError("VALIDATION_ERROR", messageFromError(error), 400, {
      issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  console.error("[api] errore non gestito:", error);
  return jsonError("INTERNAL_ERROR", "Errore interno", 500);
}
