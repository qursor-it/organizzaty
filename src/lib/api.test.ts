import { describe, it, expect } from "vitest";
import { z } from "zod";
import { ValidationError, NotFoundError, StorageUnavailableError } from "@/lib/errors";
import { handleApiError } from "@/lib/api";

describe("handleApiError", () => {
  it("traduce un AppError nel suo code/status", async () => {
    const res = handleApiError(new NotFoundError("Cliente non trovato"));
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toEqual({
      error: { code: "NOT_FOUND", message: "Cliente non trovato", details: undefined },
    });
  });

  it("archivio dei file giù: 503 col suo messaggio, senza la causa", async () => {
    const cause = new Error("connect ECONNREFUSED 10.0.0.5:9000");
    const res = handleApiError(new StorageUnavailableError(undefined, { cause }));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error.code).toBe("STORAGE_UNAVAILABLE");
    expect(JSON.stringify(body)).not.toContain("ECONNREFUSED");
  });

  it("traduce un ZodError in VALIDATION_ERROR 400 (non INTERNAL_ERROR)", async () => {
    const schema = z.object({ email: z.string().email() });
    const result = schema.safeParse({ email: "non-una-email" });
    expect(result.success).toBe(false);
    if (result.success) return;

    const res = handleApiError(result.error);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.message).toContain("email");
    expect(body.error.details.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "email" })]),
    );
  });

  it("conserva i details di un AppError", async () => {
    const res = handleApiError(new ValidationError("campo mancante", { field: "email" }));
    const body = await res.json();
    expect(body.error.details).toEqual({ field: "email" });
  });

  it("errori sconosciuti diventano INTERNAL_ERROR 500 senza esporre dettagli", async () => {
    const res = handleApiError(new Error("dettaglio interno sensibile"));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({
      error: { code: "INTERNAL_ERROR", message: "Errore interno", details: undefined },
    });
  });
});
