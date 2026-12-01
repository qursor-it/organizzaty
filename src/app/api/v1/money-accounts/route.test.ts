import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { ZodError } from "zod";
import {
  PermissionDeniedError,
  UnauthorizedError,
} from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({
  requireUser: vi.fn(),
}));
vi.mock("@/modules/money/money.service", () => ({
  createAccount: vi.fn(),
  listAccounts: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import { createAccount, listAccounts } from "@/modules/money/money.service";
import { GET, POST } from "./route";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/money-accounts", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const { status, body } = await parseJsonResponse(await GET());
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("403 when member", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(listAccounts).mockRejectedValue(
      new PermissionDeniedError("Forbidden"),
    );
    const { status, body } = await parseJsonResponse(await GET());
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("200 with data + pagination envelope", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(listAccounts).mockResolvedValue([{ id: "a1", name: "Conto" }] as never);
    const { status, body } = await parseJsonResponse(await GET());
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body).toHaveProperty("pagination");
    expect(Array.isArray(body.data)).toBe(true);
  });
});

describe("POST /api/v1/money-accounts", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({ method: "POST", body: { name: "X" } });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("400 on invalid input (Zod)", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(createAccount).mockRejectedValue(
      new ZodError([
        { code: "invalid_type", expected: "string", received: "undefined", path: ["name"], message: "Required" },
      ]),
    );
    const req = createMockRequest({ method: "POST", body: {} });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(400);
    expect(body.error).toHaveProperty("code", "VALIDATION_ERROR");
  });

  it("201 with data envelope on success", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(createAccount).mockResolvedValue({ id: "a1", name: "Conto" } as never);
    const req = createMockRequest({
      method: "POST",
      body: { name: "Conto" },
    });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(201);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("id", "a1");
  });
});
