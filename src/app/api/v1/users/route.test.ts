import { describe, it, expect, vi, beforeEach } from "vitest";
import { ZodError } from "zod";
import { Role } from "@/generated/prisma/client";
import { PermissionDeniedError, UnauthorizedError } from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/users/user.service", () => ({
  createUserWithPassword: vi.fn(),
  listUsers: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import { createUserWithPassword, listUsers } from "@/modules/users/user.service";
import { GET, POST } from "./route";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };

beforeEach(() => vi.clearAllMocks());

describe("GET /api/v1/users", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const { status, body } = await parseJsonResponse(await GET());
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("403 when member", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(listUsers).mockRejectedValue(new PermissionDeniedError());
    const { status, body } = await parseJsonResponse(await GET());
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("200 with data + pagination envelope", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(listUsers).mockResolvedValue([
      { id: "u1", name: "Mario", email: "m@test.it", role: Role.member, isActive: true, createdAt: new Date(), discordUserId: null, googleCalendarEmail: null },
    ]);
    const { status, body } = await parseJsonResponse(await GET());
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body).toHaveProperty("pagination");
    expect(Array.isArray(body.data)).toBe(true);
  });
});

describe("POST /api/v1/users", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({ method: "POST", body: {} });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("400 on validation error", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(createUserWithPassword).mockRejectedValue(
      new ZodError([{ code: "invalid_type", expected: "string", received: "undefined", path: ["email"], message: "Required" }]),
    );
    const req = createMockRequest({ method: "POST", body: {} });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(400);
    expect(body.error).toHaveProperty("code", "VALIDATION_ERROR");
  });

  it("201 with data envelope on success", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(createUserWithPassword).mockResolvedValue({
      id: "u2", name: "Nuovo", email: "n@test.it", role: Role.member, isActive: true, createdAt: new Date(), discordUserId: null, googleCalendarEmail: null,
    });
    const req = createMockRequest({
      method: "POST",
      body: { name: "Nuovo", email: "n@test.it", password: "pass123" },
    });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(201);
    expect(body).toHaveProperty("data");
  });
});
