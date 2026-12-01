import { describe, it, expect, vi, beforeEach } from "vitest";
import { ZodError } from "zod";
import { Role } from "@/generated/prisma/client";
import { PermissionDeniedError, UnauthorizedError } from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/quotes/quote.service", () => ({
  createQuote: vi.fn(),
  listQuotes: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import { createQuote, listQuotes } from "@/modules/quotes/quote.service";
import { GET, POST } from "./route";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/quotes", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("403 when permission denied", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(listQuotes).mockRejectedValue(new PermissionDeniedError());
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req));
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("400 on invalid query (Zod)", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(listQuotes).mockRejectedValue(
      new ZodError([
        {
          code: "invalid_type",
          expected: "number",
          received: "string",
          path: ["page"],
          message: "Invalid",
        },
      ]),
    );
    const req = createMockRequest({ searchParams: { page: "abc" } });
    const { status, body } = await parseJsonResponse(await GET(req));
    expect(status).toBe(400);
    expect(body.error).toHaveProperty("code", "VALIDATION_ERROR");
  });

  it("200 with data + pagination envelope", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(listQuotes).mockResolvedValue({
      items: [{ id: "q1", number: "P-0001" }],
      page: 1,
      pageSize: 20,
      total: 1,
    } as unknown as Awaited<ReturnType<typeof listQuotes>>);
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body).toHaveProperty("pagination");
    expect(Array.isArray(body.data)).toBe(true);
  });
});

describe("POST /api/v1/quotes", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({ method: "POST", body: { clientId: "c1" } });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("403 when permission denied", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(createQuote).mockRejectedValue(
      new PermissionDeniedError("Solo owner/admin"),
    );
    const req = createMockRequest({ method: "POST", body: { clientId: "c1" } });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("400 on invalid input (Zod)", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(createQuote).mockRejectedValue(
      new ZodError([
        {
          code: "invalid_type",
          expected: "string",
          received: "undefined",
          path: ["clientId"],
          message: "Required",
        },
      ]),
    );
    const req = createMockRequest({ method: "POST", body: {} });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(400);
    expect(body.error).toHaveProperty("code", "VALIDATION_ERROR");
  });

  it("201 with data envelope on success", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(createQuote).mockResolvedValue({ id: "q1", number: "P-0001" } as never);
    const req = createMockRequest({
      method: "POST",
      body: { clientId: "c1", title: "Preventivo", lines: [] },
    });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(201);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("id", "q1");
  });
});
