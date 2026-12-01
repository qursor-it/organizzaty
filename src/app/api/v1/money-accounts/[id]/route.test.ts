import { describe, it, expect, vi, beforeEach } from "vitest";
import { ZodError } from "zod";
import { Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError, UnauthorizedError } from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/money/money.service", () => ({
  getAccount: vi.fn(),
  updateAccount: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import { getAccount, updateAccount } from "@/modules/money/money.service";
import { GET, PATCH } from "./route";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };
const params = { params: Promise.resolve({ id: "a1" }) };

beforeEach(() => vi.clearAllMocks());

describe("GET /api/v1/money-accounts/[id]", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("404 when not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getAccount).mockRejectedValue(new NotFoundError("Not found"));
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("403 when forbidden", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getAccount).mockRejectedValue(new PermissionDeniedError());
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("200 with data envelope", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getAccount).mockResolvedValue({ id: "a1", name: "Conto", balance: 500 } as never);
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
  });
});

describe("PATCH /api/v1/money-accounts/[id]", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({ method: "PATCH", body: { name: "X" } });
    const { status, body } = await parseJsonResponse(await PATCH(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("400 on validation error", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(updateAccount).mockRejectedValue(
      new ZodError([{ code: "invalid_type", expected: "string", received: "number", path: ["name"], message: "Expected string" }]),
    );
    const req = createMockRequest({ method: "PATCH", body: { name: 123 } });
    const { status, body } = await parseJsonResponse(await PATCH(req, params));
    expect(status).toBe(400);
    expect(body.error).toHaveProperty("code", "VALIDATION_ERROR");
  });

  it("200 with data envelope on success", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(updateAccount).mockResolvedValue({ id: "a1", name: "Nuovo" } as never);
    const req = createMockRequest({ method: "PATCH", body: { name: "Nuovo" } });
    const { status, body } = await parseJsonResponse(await PATCH(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("name", "Nuovo");
  });
});
