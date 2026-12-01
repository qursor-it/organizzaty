import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import {
  InvalidStateTransitionError,
  NotFoundError,
  UnauthorizedError,
} from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/invoices/invoice.service", () => ({
  changeInvoiceStatus: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import { changeInvoiceStatus } from "@/modules/invoices/invoice.service";
import { POST } from "./route";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };
const params = { params: Promise.resolve({ id: "i1" }) };

beforeEach(() => vi.clearAllMocks());

describe("POST /api/v1/invoices/[id]/status", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({ method: "POST", body: { status: "paid" } });
    const { status, body } = await parseJsonResponse(await POST(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("409 on invalid state transition", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(changeInvoiceStatus).mockRejectedValue(
      new InvalidStateTransitionError("Transizione non valida"),
    );
    const req = createMockRequest({ method: "POST", body: { status: "draft" } });
    const { status, body } = await parseJsonResponse(await POST(req, params));
    expect(status).toBe(409);
    expect(body.error).toHaveProperty("code", "INVALID_STATE_TRANSITION");
  });

  it("404 when not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(changeInvoiceStatus).mockRejectedValue(new NotFoundError("Not found"));
    const req = createMockRequest({ method: "POST", body: { status: "paid" } });
    const { status, body } = await parseJsonResponse(await POST(req, params));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("200 with data envelope on success", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(changeInvoiceStatus).mockResolvedValue({ id: "i1", status: "paid" } as never);
    const req = createMockRequest({ method: "POST", body: { status: "paid" } });
    const { status, body } = await parseJsonResponse(await POST(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("status", "paid");
    expect(changeInvoiceStatus).toHaveBeenCalledWith(owner, "i1", { status: "paid" });
  });
});
