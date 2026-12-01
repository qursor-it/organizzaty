import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import {
  ConflictError,
  NotFoundError,
  PermissionDeniedError,
  UnauthorizedError,
} from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/quotes/quote-version.service", () => ({
  consumeQuoteVersionRateLimit: vi.fn(() => ({ ok: true, retryAfterMs: 0 })),
  getQuoteVersionPdfDownload: vi.fn(),
  regenerateVersionPdf: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import {
  consumeQuoteVersionRateLimit,
  getQuoteVersionPdfDownload,
  regenerateVersionPdf,
} from "@/modules/quotes/quote-version.service";
import { GET, POST } from "./route";

const owner = {
  id: "o1",
  name: "Owner",
  email: "o@test.it",
  role: Role.owner,
  isActive: true,
  isServiceAccount: false, organizationId: "default-organization",
  moduleAccess: {},
};
const params = { params: Promise.resolve({ id: "q1", versionId: "v1" }) };

beforeEach(() => vi.clearAllMocks());

describe("GET /api/v1/quotes/[id]/versions/[versionId]/pdf", () => {
  it("senza autenticazione: 401", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const { status, body } = await parseJsonResponse(
      await GET(createMockRequest(), params),
    );
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("versione senza PDF (o inesistente): 404", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getQuoteVersionPdfDownload).mockRejectedValue(
      new NotFoundError("Questa versione non ha ancora un PDF"),
    );
    const { status, body } = await parseJsonResponse(
      await GET(createMockRequest(), params),
    );
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("scarica il PDF col nome in RFC 5987", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getQuoteVersionPdfDownload).mockResolvedValue({
      // Il numero del preventivo può contenere spazi o accenti: il nome non
      // deve mai finire interpolato grezzo dentro l'header.
      fileName: "preventivo PRV-2026-001-v1.pdf",
      data: Buffer.from("%PDF-"),
    });
    const response = await GET(createMockRequest(), params);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    expect(response.headers.get("Content-Disposition")).toBe(
      "attachment; filename*=UTF-8''preventivo%20PRV-2026-001-v1.pdf",
    );
    // Niente content-sniffing su byte che arrivano da un documento utente.
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });
});

describe("POST /api/v1/quotes/[id]/versions/[versionId]/pdf", () => {
  it.each([
    [new PermissionDeniedError(), 403, "FORBIDDEN"],
    [new NotFoundError("Versione non trovata"), 404, "NOT_FOUND"],
    [new ConflictError("Questa versione ha già un PDF"), 409, "CONFLICT"],
  ])("errore %# del service: stato %s", async (error, atteso, code) => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(regenerateVersionPdf).mockRejectedValue(error);
    const { status, body } = await parseJsonResponse(
      await POST(createMockRequest({ method: "POST" }), params),
    );
    expect(status).toBe(atteso);
    expect(body.error).toHaveProperty("code", code);
  });

  it("oltre il tetto di generazioni: 429, niente ristampa", async () => {
    // Stesso bucket della creazione: le due rotte non si sommano.
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(consumeQuoteVersionRateLimit).mockResolvedValueOnce({
      ok: false,
      retryAfterMs: 30_000,
    });
    const response = await POST(createMockRequest({ method: "POST" }), params);
    const { status, body } = await parseJsonResponse(response);
    expect(status).toBe(429);
    expect(body.error).toHaveProperty("code", "TOO_MANY_REQUESTS");
    expect(response.headers.get("Retry-After")).toBe("30");
    expect(regenerateVersionPdf).not.toHaveBeenCalled();
  });

  it("rigenerazione riuscita: 201 con il PDF registrato", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(regenerateVersionPdf).mockResolvedValue({
      id: "v1",
      versionNumber: 1,
      pdf: { id: "pdf1" },
    } as never);
    const { status, body } = await parseJsonResponse(
      await POST(createMockRequest({ method: "POST" }), params),
    );
    expect(status).toBe(201);
    expect(body.data).toHaveProperty("versionNumber", 1);
  });
});
