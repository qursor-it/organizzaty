import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError, UnauthorizedError } from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/notes/note.service", () => ({ duplicateNote: vi.fn() }));

import { requireUser } from "@/lib/auth";
import { duplicateNote } from "@/modules/notes/note.service";
import { POST } from "./route";

const member = { id: "m1", name: "Member", email: "m@test.it", role: Role.member, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };
const params = { params: Promise.resolve({ id: "n1" }) };

beforeEach(() => vi.clearAllMocks());

describe("POST /api/v1/notes/[id]/duplicate", () => {
  it("401 quando non autenticato", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const { status, body } = await parseJsonResponse(
      await POST(createMockRequest({ method: "POST" }), params),
    );
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
    expect(duplicateNote).not.toHaveBeenCalled();
  });

  it.each([
    [new PermissionDeniedError(), 403, "FORBIDDEN"],
    [new NotFoundError("Nota non trovata"), 404, "NOT_FOUND"],
  ])("%s → %i", async (error, expectedStatus, code) => {
    vi.mocked(requireUser).mockResolvedValue(member);
    vi.mocked(duplicateNote).mockRejectedValue(error);
    const { status, body } = await parseJsonResponse(
      await POST(createMockRequest({ method: "POST" }), params),
    );
    expect(status).toBe(expectedStatus);
    expect(body.error).toHaveProperty("code", code);
  });

  it("201 con la copia nell'envelope data", async () => {
    vi.mocked(requireUser).mockResolvedValue(member);
    vi.mocked(duplicateNote).mockResolvedValue({ id: "copy" } as never);
    const { status, body } = await parseJsonResponse(
      await POST(createMockRequest({ method: "POST" }), params),
    );
    expect(status).toBe(201);
    expect(body.data).toHaveProperty("id", "copy");
    expect(duplicateNote).toHaveBeenCalledWith(member, "n1");
  });
});
