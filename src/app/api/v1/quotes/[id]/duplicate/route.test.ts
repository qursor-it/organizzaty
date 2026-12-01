import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError, UnauthorizedError } from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/quotes/quote.service", () => ({ duplicateQuote: vi.fn() }));

import { requireUser } from "@/lib/auth";
import { duplicateQuote } from "@/modules/quotes/quote.service";
import { POST } from "./route";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };
const params = { params: Promise.resolve({ id: "q1" }) };

beforeEach(() => vi.clearAllMocks());

describe("POST /api/v1/quotes/[id]/duplicate", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const { status, body } = await parseJsonResponse(
      await POST(createMockRequest({ method: "POST" }), params),
    );
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
    expect(duplicateQuote).not.toHaveBeenCalled();
  });

  it.each([
    [new PermissionDeniedError(), 403, "FORBIDDEN"],
    [new NotFoundError("Preventivo non trovato"), 404, "NOT_FOUND"],
  ])("%s → %i", async (error, expectedStatus, code) => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(duplicateQuote).mockRejectedValue(error);
    const { status, body } = await parseJsonResponse(
      await POST(createMockRequest({ method: "POST" }), params),
    );
    expect(status).toBe(expectedStatus);
    expect(body.error).toHaveProperty("code", code);
  });

  it("201 with the copy in the data envelope", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(duplicateQuote).mockResolvedValue({ id: "copy", number: "PRV-2026-002" } as never);
    const { status, body } = await parseJsonResponse(
      await POST(createMockRequest({ method: "POST" }), params),
    );
    expect(status).toBe(201);
    expect(body.data).toHaveProperty("id", "copy");
    expect(duplicateQuote).toHaveBeenCalledWith(owner, "q1");
  });
});
