import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import {
  NotFoundError,
  PermissionDeniedError,
  UnauthorizedError,
} from "@/lib/errors";
import { ValidationError } from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/quotes/quote-version.service", () => ({
  consumeQuoteVersionRateLimit: vi.fn(() => ({ ok: true, retryAfterMs: 0 })),
  createQuoteVersion: vi.fn(),
  listQuoteVersions: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import {
  consumeQuoteVersionRateLimit,
  createQuoteVersion,
  listQuoteVersions,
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
const params = { params: Promise.resolve({ id: "q1" }) };

beforeEach(() => vi.clearAllMocks());

describe("/api/v1/quotes/[id]/versions", () => {
  it("POST senza autenticazione: 401", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const { status, body } = await parseJsonResponse(
      await POST(createMockRequest({ method: "POST" }), params),
    );
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  // Gli errori del service arrivano al chiamante nell'envelope standard, con
  // il messaggio intatto: per una bozza incompleta è l'elenco di ciò che manca.
  it.each([
    [new PermissionDeniedError(), 403, "FORBIDDEN"],
    [new NotFoundError("Preventivo non trovato"), 404, "NOT_FOUND"],
    [
      new ValidationError("Il preventivo non è completo: manca il cliente."),
      400,
      "VALIDATION_ERROR",
    ],
  ])("POST con errore %# del service: stato %s", async (error, atteso, code) => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(createQuoteVersion).mockRejectedValue(error);
    const { status, body } = await parseJsonResponse(
      await POST(createMockRequest({ method: "POST" }), params),
    );
    expect(status).toBe(atteso);
    expect(body.error).toHaveProperty("code", code);
  });

  it("POST riuscita: 201 con la versione creata", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(createQuoteVersion).mockResolvedValue({
      id: "v1",
      versionNumber: 1,
    } as never);
    const { status, body } = await parseJsonResponse(
      await POST(createMockRequest({ method: "POST" }), params),
    );
    expect(status).toBe(201);
    expect(body.data).toHaveProperty("versionNumber", 1);
  });

  it("POST oltre il tetto di generazioni: 429, niente lavoro costoso", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(consumeQuoteVersionRateLimit).mockResolvedValueOnce({
      ok: false,
      retryAfterMs: 90_000,
    });
    const response = await POST(createMockRequest({ method: "POST" }), params);
    const { status, body } = await parseJsonResponse(response);
    expect(status).toBe(429);
    expect(body.error).toHaveProperty("code", "TOO_MANY_REQUESTS");
    expect(response.headers.get("Retry-After")).toBe("90");
    expect(createQuoteVersion).not.toHaveBeenCalled();
  });

  it("POST senza permesso: 403 e il tetto del preventivo resta intatto", async () => {
    // L'ordine conta: se il tetto si consumasse prima del permesso, un member
    // potrebbe esaurire il bucket del preventivo a danno di chi può generare.
    vi.mocked(requireUser).mockResolvedValue({ ...owner, role: Role.member });
    const { status, body } = await parseJsonResponse(
      await POST(createMockRequest({ method: "POST" }), params),
    );
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
    expect(consumeQuoteVersionRateLimit).not.toHaveBeenCalled();
  });

  it("GET: elenco nell'envelope standard", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(listQuoteVersions).mockResolvedValue([
      { id: "v1", versionNumber: 1, hasPdf: true },
    ] as never);
    const { status, body } = await parseJsonResponse(
      await GET(createMockRequest(), params),
    );
    expect(status).toBe(200);
    expect(body.data).toHaveLength(1);
  });
});
