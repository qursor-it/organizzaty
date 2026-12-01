import { describe, it, expect, vi, beforeEach } from "vitest";
import { ZodError } from "zod";
import { Role } from "@/generated/prisma/client";
import { PermissionDeniedError, UnauthorizedError } from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/money/money.service", () => ({
  createMovement: vi.fn(),
  listMovements: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import { createMovement, listMovements } from "@/modules/money/money.service";
import { GET, POST } from "./route";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };

beforeEach(() => vi.clearAllMocks());

describe("GET /api/v1/money-movements", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({ url: "http://localhost:3000/api/v1/money-movements" });
    const { status, body } = await parseJsonResponse(await GET(req));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("403 when forbidden", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(listMovements).mockRejectedValue(new PermissionDeniedError());
    const req = createMockRequest({ url: "http://localhost:3000/api/v1/money-movements" });
    const { status, body } = await parseJsonResponse(await GET(req));
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("200 with data + pagination envelope", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(listMovements).mockResolvedValue({
      items: [{ id: "mv1" }],
      total: 1,
      page: 1,
      pageSize: 20,
    } as never);
    const req = createMockRequest({ url: "http://localhost:3000/api/v1/money-movements" });
    const { status, body } = await parseJsonResponse(await GET(req));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body).toHaveProperty("pagination");
    expect(Array.isArray(body.data)).toBe(true);
  });
});

describe("POST /api/v1/money-movements", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({ method: "POST", body: {} });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("400 on validation error", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(createMovement).mockRejectedValue(
      new ZodError([{ code: "invalid_type", expected: "number", received: "undefined", path: ["amount"], message: "Required" }]),
    );
    const req = createMockRequest({ method: "POST", body: {} });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(400);
    expect(body.error).toHaveProperty("code", "VALIDATION_ERROR");
  });

  it("201 with data envelope on success", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(createMovement).mockResolvedValue({ id: "mv1", amount: 100 } as never);
    const req = createMockRequest({ method: "POST", body: { toAccountId: "a1", amount: 100 } });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(201);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("id", "mv1");
  });
});
