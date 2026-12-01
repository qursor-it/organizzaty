import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  AppError,
  ConflictError,
  InvalidStateTransitionError,
  NotFoundError,
  OrganizationLockedError,
  PermissionDeniedError,
  RateLimitedError,
  StorageUnavailableError,
  UnauthorizedError,
  ValidationError,
  isAppError,
  messageFromError,
} from "@/lib/errors";

describe("errori applicativi", () => {
  it("ogni errore espone code e httpStatus coerenti", () => {
    expect(new ValidationError().code).toBe("VALIDATION_ERROR");
    expect(new ValidationError().httpStatus).toBe(400);
    expect(new UnauthorizedError().httpStatus).toBe(401);
    expect(new PermissionDeniedError().httpStatus).toBe(403);
    expect(new NotFoundError().httpStatus).toBe(404);
    expect(new ConflictError().httpStatus).toBe(409);
    expect(new InvalidStateTransitionError().code).toBe(
      "INVALID_STATE_TRANSITION",
    );
    expect(new InvalidStateTransitionError().httpStatus).toBe(409);
    expect(new StorageUnavailableError().code).toBe("STORAGE_UNAVAILABLE");
    expect(new StorageUnavailableError().httpStatus).toBe(503);
  });

  it("conserva messaggio e details", () => {
    const err = new ValidationError("campo mancante", { field: "email" });
    expect(err.message).toBe("campo mancante");
    expect(err.details).toEqual({ field: "email" });
  });

  it("è istanza di AppError e Error", () => {
    const err = new NotFoundError();
    expect(err).toBeInstanceOf(AppError);
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("NotFoundError");
  });

  it("isAppError distingue gli errori applicativi", () => {
    expect(isAppError(new ConflictError())).toBe(true);
    expect(isAppError(new Error("boom"))).toBe(false);
    expect(isAppError("stringa")).toBe(false);
  });
});

describe("messageFromError", () => {
  it("usa il messaggio degli AppError", () => {
    expect(messageFromError(new ConflictError("Email già registrata"))).toBe(
      "Email già registrata",
    );
  });

  it("estrae il primo problema da un ZodError con il campo", () => {
    const schema = z.object({ email: z.string().email() });
    const result = schema.safeParse({ email: "non-una-email" });
    expect(result.success).toBe(false);
    if (!result.success) {
      const msg = messageFromError(result.error);
      expect(msg).toContain("email");
    }
  });

  it("messaggio generico per errori sconosciuti (niente stack trace)", () => {
    expect(messageFromError(new Error("dettaglio interno"))).toBe(
      "Si è verificato un errore imprevisto",
    );
  });
});

describe("OrganizationLockedError", () => {
  it("locked e' 402, suspended e deleting sono 403, con stato e data nei dettagli", () => {
    const since = new Date("2026-10-01T00:00:00.000Z");
    const locked = new OrganizationLockedError("locked", since);
    expect([locked.code, locked.httpStatus]).toEqual(["ORGANIZATION_LOCKED", 402]);
    expect(locked.details).toEqual({ state: "locked", lockedSince: since.toISOString() });
    expect(isAppError(locked)).toBe(true);
    const suspended = new OrganizationLockedError("suspended", null);
    expect([suspended.code, suspended.httpStatus]).toEqual(["ORGANIZATION_SUSPENDED", 403]);
    expect(suspended.details).toEqual({ state: "suspended", lockedSince: null });
    const deleting = new OrganizationLockedError("deleting", null);
    expect([deleting.code, deleting.httpStatus]).toEqual(["ORGANIZATION_DELETING", 403]);
  });

  it("RateLimitedError e' un 429 con il tempo di attesa nei details", () => {
    const limited = new RateLimitedError("Piano piano", 5000);
    expect([limited.code, limited.httpStatus, limited.message]).toEqual(["TOO_MANY_REQUESTS", 429, "Piano piano"]);
    expect(limited.details).toEqual({ retryAfterMs: 5000 });
    expect(isAppError(limited)).toBe(true);
    expect(new RateLimitedError().details).toBeUndefined();
  });
});
