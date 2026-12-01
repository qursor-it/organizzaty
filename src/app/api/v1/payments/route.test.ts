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
vi.mock("@/modules/payments/payment.service", () => ({
  createPayment: vi.fn(),
  listPayments: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import { createPayment, listPayments } from "@/modules/payments/payment.service";
import { GET, POST } from "./route";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/payments", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("403 when permission denied", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(listPayments).mockRejectedValue(
      new PermissionDeniedError("Solo owner/admin"),
    );
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req));
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("400 on invalid query (Zod)", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(listPayments).mockRejectedValue(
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
    vi.mocked(listPayments).mockResolvedValue({
      items: [{ id: "p1", amount: 100 }],
      page: 1,
      pageSize: 20,
      total: 1,
    } as unknown as Awaited<ReturnType<typeof listPayments>>);
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body).toHaveProperty("pagination");
    expect(Array.isArray(body.data)).toBe(true);
  });
});

describe("POST /api/v1/payments", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({
      method: "POST",
      body: { clientId: "c1", amount: 100 },
    });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("400 on invalid input (Zod)", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(createPayment).mockRejectedValue(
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

  it("404 when client not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(createPayment).mockRejectedValue(
      new NotFoundError("Cliente non trovato"),
    );
    const req = createMockRequest({
      method: "POST",
      body: { clientId: "missing", amount: 100 },
    });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("201 with data envelope on success", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(createPayment).mockResolvedValue({ id: "p1", amount: 100 } as never);
    const req = createMockRequest({
      method: "POST",
      body: { clientId: "c1", amount: 100, method: "bank_transfer" },
    });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(201);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("id", "p1");
  });
});
