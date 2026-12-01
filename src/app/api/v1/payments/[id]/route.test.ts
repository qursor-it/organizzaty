import { describe, it, expect, vi, beforeEach } from "vitest";
import { ZodError } from "zod";
import { Role } from "@/generated/prisma/client";
import {
  NotFoundError,
  PermissionDeniedError,
  UnauthorizedError,
} from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/payments/payment.service", () => ({
  archivePayment: vi.fn(),
  getPayment: vi.fn(),
  updatePayment: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import {
  archivePayment,
  getPayment,
  updatePayment,
} from "@/modules/payments/payment.service";
import { GET, PATCH, DELETE } from "./route";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };
const params = { params: Promise.resolve({ id: "p1" }) };

beforeEach(() => vi.clearAllMocks());

describe("GET /api/v1/payments/[id]", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("403 when permission denied", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getPayment).mockRejectedValue(
      new PermissionDeniedError("Solo owner/admin"),
    );
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("404 when not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getPayment).mockRejectedValue(
      new NotFoundError("Pagamento non trovato"),
    );
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("200 with data envelope", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getPayment).mockResolvedValue({ id: "p1", amount: 100 } as never);
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("id", "p1");
  });
});

describe("PATCH /api/v1/payments/[id]", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({ method: "PATCH", body: { amount: 200 } });
    const { status, body } = await parseJsonResponse(await PATCH(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("400 on invalid input (Zod)", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(updatePayment).mockRejectedValue(
      new ZodError([
        {
          code: "too_small",
          minimum: 0,
          type: "number",
          inclusive: false,
          path: ["amount"],
          message: "Importo non valido",
        },
      ]),
    );
    const req = createMockRequest({ method: "PATCH", body: { amount: -1 } });
    const { status, body } = await parseJsonResponse(await PATCH(req, params));
    expect(status).toBe(400);
    expect(body.error).toHaveProperty("code", "VALIDATION_ERROR");
  });

  it("404 when not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(updatePayment).mockRejectedValue(
      new NotFoundError("Pagamento non trovato"),
    );
    const req = createMockRequest({ method: "PATCH", body: { amount: 200 } });
    const { status, body } = await parseJsonResponse(await PATCH(req, params));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("200 with data envelope on success", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(updatePayment).mockResolvedValue({ id: "p1", amount: 200 } as never);
    const req = createMockRequest({ method: "PATCH", body: { amount: 200 } });
    const { status, body } = await parseJsonResponse(await PATCH(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("amount", 200);
  });
});

describe("DELETE /api/v1/payments/[id]", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({ method: "DELETE" });
    const { status, body } = await parseJsonResponse(await DELETE(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("403 when permission denied", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(archivePayment).mockRejectedValue(
      new PermissionDeniedError("Solo owner/admin"),
    );
    const req = createMockRequest({ method: "DELETE" });
    const { status, body } = await parseJsonResponse(await DELETE(req, params));
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("404 when not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(archivePayment).mockRejectedValue(
      new NotFoundError("Pagamento non trovato"),
    );
    const req = createMockRequest({ method: "DELETE" });
    const { status, body } = await parseJsonResponse(await DELETE(req, params));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("200 with data envelope on success", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(archivePayment).mockResolvedValue(undefined as never);
    const req = createMockRequest({ method: "DELETE" });
    const { status, body } = await parseJsonResponse(await DELETE(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("ok", true);
  });
});
