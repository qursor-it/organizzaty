import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError, UnauthorizedError } from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/invoices/invoice.service", () => ({
  archiveInvoice: vi.fn(),
  getInvoice: vi.fn(),
  updateInvoice: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import {
  archiveInvoice,
  getInvoice,
  updateInvoice,
} from "@/modules/invoices/invoice.service";
import { GET, PATCH, DELETE } from "./route";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };
const params = { params: Promise.resolve({ id: "i1" }) };

beforeEach(() => vi.clearAllMocks());

describe("GET /api/v1/invoices/[id]", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("404 when not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getInvoice).mockRejectedValue(new NotFoundError("Not found"));
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("200 with data envelope", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(getInvoice).mockResolvedValue({ id: "i1", number: "INV-1" } as never);
    const req = createMockRequest();
    const { status, body } = await parseJsonResponse(await GET(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("id", "i1");
  });
});

describe("PATCH /api/v1/invoices/[id]", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({ method: "PATCH", body: { notes: "x" } });
    const { status, body } = await parseJsonResponse(await PATCH(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("403 when forbidden (accepted quote / non-admin)", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(updateInvoice).mockRejectedValue(new PermissionDeniedError());
    const req = createMockRequest({ method: "PATCH", body: { notes: "x" } });
    const { status, body } = await parseJsonResponse(await PATCH(req, params));
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("404 when not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(updateInvoice).mockRejectedValue(new NotFoundError("Not found"));
    const req = createMockRequest({ method: "PATCH", body: { notes: "x" } });
    const { status, body } = await parseJsonResponse(await PATCH(req, params));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("200 with data envelope on success", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(updateInvoice).mockResolvedValue({ id: "i1", notes: "x" } as never);
    const req = createMockRequest({ method: "PATCH", body: { notes: "x" } });
    const { status, body } = await parseJsonResponse(await PATCH(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toHaveProperty("id", "i1");
  });
});

describe("DELETE /api/v1/invoices/[id]", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const req = createMockRequest({ method: "DELETE" });
    const { status, body } = await parseJsonResponse(await DELETE(req, params));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("404 when not found", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(archiveInvoice).mockRejectedValue(new NotFoundError("Not found"));
    const req = createMockRequest({ method: "DELETE" });
    const { status, body } = await parseJsonResponse(await DELETE(req, params));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("200 with { ok: true } envelope on success", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(archiveInvoice).mockResolvedValue(undefined as never);
    const req = createMockRequest({ method: "DELETE" });
    const { status, body } = await parseJsonResponse(await DELETE(req, params));
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toEqual({ ok: true });
  });
});
