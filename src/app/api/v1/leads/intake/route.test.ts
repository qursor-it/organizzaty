import { describe, it, expect, vi, beforeEach } from "vitest";
import { ZodError } from "zod";
import { PermissionDeniedError } from "@/lib/errors";
import { createMockRequest, parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth/api-token", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/api-token")>()),
  resolveLeadFormTokenUser: vi.fn(),
}));
vi.mock("@/lib/client-ip", () => ({ clientIpFromHeaders: vi.fn(async () => "1.2.3.4") }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimit: vi.fn(async () => ({ ok: true, retryAfterMs: 0 })),
  rateLimitReset: vi.fn(),
}));
vi.mock("@/lib/organization-context", () => ({
  withOrganization: (_id: string, fn: () => unknown) => fn(),
}));
vi.mock("@/modules/subscriptions/subscription.entitlements", () => ({
  getEntitlements: vi.fn(async () => ({ writable: true, state: "active", lockedSince: null })),
}));
vi.mock("@/modules/leads/lead.service", () => ({ createLeadFromForm: vi.fn() }));

import { resolveLeadFormTokenUser } from "@/lib/auth/api-token";
import { rateLimit } from "@/lib/rate-limit";
import { createLeadFromForm } from "@/modules/leads/lead.service";
import { POST } from "./route";

const actor = { id: "sa1", organizationId: "org1", isActive: true } as never;
const auth = { authorization: "Bearer hub_form_abc" };
const url = "http://localhost:3000/api/v1/leads/intake";

beforeEach(() => vi.clearAllMocks());

describe("POST /api/v1/leads/intake", () => {
  it("401 senza token valido", async () => {
    vi.mocked(resolveLeadFormTokenUser).mockResolvedValue(null);
    const { status, body } = await parseJsonResponse(await POST(createMockRequest({ method: "POST", url, body: {} })));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("403 se la chiamata arriva da un browser (Origin), prima di guardare il token", async () => {
    const req = createMockRequest({ method: "POST", url, body: {}, headers: { ...auth, origin: "https://sito.it" } });
    const { status } = await parseJsonResponse(await POST(req));
    expect(status).toBe(403);
    expect(resolveLeadFormTokenUser).not.toHaveBeenCalled();
  });

  it("429 oltre il tetto di tentativi per IP, anche con la chiave giusta", async () => {
    vi.mocked(rateLimit).mockResolvedValueOnce({ ok: false, retryAfterMs: 1000 });
    const req = createMockRequest({ method: "POST", url, body: {}, headers: auth });
    const { status } = await parseJsonResponse(await POST(req));
    expect(status).toBe(429);
    expect(resolveLeadFormTokenUser).not.toHaveBeenCalled();
  });

  it("400 con input non valido", async () => {
    vi.mocked(resolveLeadFormTokenUser).mockResolvedValue(actor);
    vi.mocked(createLeadFromForm).mockRejectedValue(new ZodError([]));
    const req = createMockRequest({ method: "POST", url, body: {}, headers: auth });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(400);
    expect(body.error).toHaveProperty("code", "VALIDATION_ERROR");
  });

  it("403 con permesso negato", async () => {
    vi.mocked(resolveLeadFormTokenUser).mockResolvedValue(actor);
    vi.mocked(createLeadFromForm).mockRejectedValue(new PermissionDeniedError());
    const req = createMockRequest({ method: "POST", url, body: {}, headers: auth });
    expect((await parseJsonResponse(await POST(req))).status).toBe(403);
  });

  it("201 con il solo id del lead creato", async () => {
    vi.mocked(resolveLeadFormTokenUser).mockResolvedValue(actor);
    vi.mocked(createLeadFromForm).mockResolvedValue({ id: "l1" });
    const req = createMockRequest({ method: "POST", url, body: { name: "A", email: "a@b.it" }, headers: auth });
    const { status, body } = await parseJsonResponse(await POST(req));
    expect(status).toBe(201);
    expect(body).toEqual({ data: { id: "l1" } });
    expect(createLeadFromForm).toHaveBeenCalledWith(actor, { name: "A", email: "a@b.it" });
  });
});
