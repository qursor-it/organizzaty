import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError, UnauthorizedError } from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/invoices/invoice.service", () => ({ duplicateInvoice: vi.fn() }));

import { requireUser } from "@/lib/auth";
import { duplicateInvoice } from "@/modules/invoices/invoice.service";
import { POST } from "./route";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };
const params = { params: Promise.resolve({ id: "i1" }) };

beforeEach(() => vi.clearAllMocks());

describe("POST /api/v1/invoices/[id]/duplicate", () => {
  it("401 quando non autenticato", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const { status, body } = await parseJsonResponse(
      await POST(createMockRequest({ method: "POST" }), params),
    );
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
    expect(duplicateInvoice).not.toHaveBeenCalled();
  });

  it.each([
    [new PermissionDeniedError(), 403, "FORBIDDEN"],
    [new NotFoundError("Fattura non trovata"), 404, "NOT_FOUND"],
  ])("%s → %i", async (error, expectedStatus, code) => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(duplicateInvoice).mockRejectedValue(error);
    const { status, body } = await parseJsonResponse(
      await POST(createMockRequest({ method: "POST" }), params),
    );
    expect(status).toBe(expectedStatus);
    expect(body.error).toHaveProperty("code", code);
  });

  it("201 con la copia nell'envelope data", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(duplicateInvoice).mockResolvedValue({ id: "copy" } as never);
    const { status, body } = await parseJsonResponse(
      await POST(createMockRequest({ method: "POST" }), params),
    );
    expect(status).toBe(201);
    expect(body.data).toHaveProperty("id", "copy");
    expect(duplicateInvoice).toHaveBeenCalledWith(owner, "i1");
  });
});
