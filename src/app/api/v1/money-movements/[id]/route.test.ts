import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError, UnauthorizedError } from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/money/money.service", () => ({
  deleteMovement: vi.fn(),
  getMovement: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import { deleteMovement, getMovement } from "@/modules/money/money.service";
import { GET, DELETE } from "./route";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };
const params = { params: Promise.resolve({ id: "mv1" }) };

beforeEach(() => vi.clearAllMocks());

describe("GET /api/v1/money-movements/[id]", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("403 when forbidden", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getMovement).mockRejectedValue(new PermissionDeniedError());
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("404 when not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getMovement).mockResolvedValue(null);
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("200 with data envelope", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getMovement).mockResolvedValue({ id: "mv1", amount: 100 } as never);
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("id", "mv1");
  });
});

describe("DELETE /api/v1/money-movements/[id]", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({ method: "DELETE" });
    const { status, body } = await parseJsonResponse(await DELETE(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("404 when not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(deleteMovement).mockRejectedValue(new NotFoundError("Not found"));
    const req = createMockRequest({ method: "DELETE" });
    const { status, body } = await parseJsonResponse(await DELETE(req, params));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("200 on successful delete", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(deleteMovement).mockResolvedValue(undefined as never);
    const req = createMockRequest({ method: "DELETE" });
    const { status, body } = await parseJsonResponse(await DELETE(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
  });
});
