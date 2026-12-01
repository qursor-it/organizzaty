import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import {
  InvalidStateTransitionError,
  NotFoundError,
  UnauthorizedError,
} from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/quotes/quote.service", () => ({
  changeQuoteStatus: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import { changeQuoteStatus } from "@/modules/quotes/quote.service";
import { POST } from "./route";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };
const params = { params: Promise.resolve({ id: "q1" }) };

beforeEach(() => vi.clearAllMocks());

describe("POST /api/v1/quotes/[id]/status", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({ method: "POST", body: { status: "sent" } });
    const { status, body } = await parseJsonResponse(await POST(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("404 when not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(changeQuoteStatus).mockRejectedValue(
      new NotFoundError("Preventivo non trovato"),
    );
    const req = createMockRequest({ method: "POST", body: { status: "sent" } });
    const { status, body } = await parseJsonResponse(await POST(req, params));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("409 on invalid state transition", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(changeQuoteStatus).mockRejectedValue(
      new InvalidStateTransitionError(
        'Non è possibile passare da "Fatturato" a "Bozza"',
      ),
    );
    const req = createMockRequest({ method: "POST", body: { status: "draft" } });
    const { status, body } = await parseJsonResponse(await POST(req, params));
    expect(status).toBe(409);
    expect(body.error).toHaveProperty("code", "INVALID_STATE_TRANSITION");
  });

  it("200 with data envelope on success", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(changeQuoteStatus).mockResolvedValue({ id: "q1", status: "sent" } as never);
    const req = createMockRequest({ method: "POST", body: { status: "sent" } });
    const { status, body } = await parseJsonResponse(await POST(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("status", "sent");
    expect(changeQuoteStatus).toHaveBeenCalledWith(owner, "q1", { status: "sent" });
  });
});
