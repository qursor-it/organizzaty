import { describe, it, expect, vi, beforeEach } from "vitest";
import { ZodError } from "zod";
import { Role } from "@/generated/prisma/client";
import {
  NotFoundError,
  PermissionDeniedError,
  UnauthorizedError,
} from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/quotes/quote.service", () => ({
  archiveQuote: vi.fn(),
  getQuote: vi.fn(),
  updateQuote: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import {
  archiveQuote,
  getQuote,
  updateQuote,
} from "@/modules/quotes/quote.service";
import { GET, PATCH, DELETE } from "./route";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };
const params = { params: Promise.resolve({ id: "q1" }) };

beforeEach(() => vi.clearAllMocks());

describe("GET /api/v1/quotes/[id]", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("403 when permission denied", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getQuote).mockRejectedValue(new PermissionDeniedError());
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("404 when not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getQuote).mockRejectedValue(
      new NotFoundError("Preventivo non trovato"),
    );
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("200 with data envelope", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getQuote).mockResolvedValue({ id: "q1", number: "P-0001" } as never);
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("id", "q1");
  });
});

describe("PATCH /api/v1/quotes/[id]", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({ method: "PATCH", body: { title: "X" } });
    const { status, body } = await parseJsonResponse(await PATCH(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("400 on invalid input (Zod)", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(updateQuote).mockRejectedValue(
      new ZodError([
        {
          code: "too_small",
          minimum: 1,
          type: "array",
          inclusive: true,
          path: ["lines"],
          message: "Almeno una riga",
        },
      ]),
    );
    const req = createMockRequest({ method: "PATCH", body: { lines: [] } });
    const { status, body } = await parseJsonResponse(await PATCH(req, params));
    expect(status).toBe(400);
    expect(body.error).toHaveProperty("code", "VALIDATION_ERROR");
  });

  it("404 when not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(updateQuote).mockRejectedValue(
      new NotFoundError("Preventivo non trovato"),
    );
    const req = createMockRequest({ method: "PATCH", body: { title: "X" } });
    const { status, body } = await parseJsonResponse(await PATCH(req, params));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("200 with data envelope on success", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(updateQuote).mockResolvedValue({ id: "q1", title: "Nuovo titolo" } as never);
    const req = createMockRequest({
      method: "PATCH",
      body: { title: "Nuovo titolo" },
    });
    const { status, body } = await parseJsonResponse(await PATCH(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("title", "Nuovo titolo");
  });
});

describe("DELETE /api/v1/quotes/[id]", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({ method: "DELETE" });
    const { status, body } = await parseJsonResponse(await DELETE(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("403 when permission denied", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(archiveQuote).mockRejectedValue(
      new PermissionDeniedError("Solo owner/admin"),
    );
    const req = createMockRequest({ method: "DELETE" });
    const { status, body } = await parseJsonResponse(await DELETE(req, params));
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("404 when not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(archiveQuote).mockRejectedValue(
      new NotFoundError("Preventivo non trovato"),
    );
    const req = createMockRequest({ method: "DELETE" });
    const { status, body } = await parseJsonResponse(await DELETE(req, params));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("200 with data envelope on success", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(archiveQuote).mockResolvedValue(undefined as never);
    const req = createMockRequest({ method: "DELETE" });
    const { status, body } = await parseJsonResponse(await DELETE(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("ok", true);
  });
});
