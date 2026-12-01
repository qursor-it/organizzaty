import { describe, it, expect, vi, beforeEach } from "vitest";
import { ZodError } from "zod";
import { Role } from "@/generated/prisma/client";
import { NotFoundError, UnauthorizedError } from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/payments/payment.service", () => ({
  changePaymentStatus: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import { changePaymentStatus } from "@/modules/payments/payment.service";
import { POST } from "./route";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };
const params = { params: Promise.resolve({ id: "p1" }) };

beforeEach(() => vi.clearAllMocks());

describe("POST /api/v1/payments/[id]/status", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({
      method: "POST",
      body: { status: "received" },
    });
    const { status, body } = await parseJsonResponse(await POST(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("400 on invalid input (Zod)", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(changePaymentStatus).mockRejectedValue(
      new ZodError([
        {
          code: "invalid_enum_value",
          options: ["pending", "received", "cancelled"],
          received: "bogus",
          path: ["status"],
          message: "Stato non valido",
        },
      ]),
    );
    const req = createMockRequest({ method: "POST", body: { status: "bogus" } });
    const { status, body } = await parseJsonResponse(await POST(req, params));
    expect(status).toBe(400);
    expect(body.error).toHaveProperty("code", "VALIDATION_ERROR");
  });

  it("404 when not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(changePaymentStatus).mockRejectedValue(
      new NotFoundError("Pagamento non trovato"),
    );
    const req = createMockRequest({
      method: "POST",
      body: { status: "received" },
    });
    const { status, body } = await parseJsonResponse(await POST(req, params));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("200 with data envelope on success", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(changePaymentStatus).mockResolvedValue({
      id: "p1",
      status: "received",
    } as unknown as Awaited<ReturnType<typeof changePaymentStatus>>);
    const req = createMockRequest({
      method: "POST",
      body: { status: "received" },
    });
    const { status, body } = await parseJsonResponse(await POST(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("status", "received");
  });
});
