import { describe, it, expect, vi, beforeEach } from "vitest";
import { parseJsonResponse } from "@/tests/helpers/request";
import { NextRequest } from "next/server";

vi.mock("next-auth", () => {
  class AuthError extends Error {
    type: string;
    constructor(type: string) {
      super(type);
      this.type = type;
      this.name = "AuthError";
    }
  }
  return { AuthError };
});
vi.mock("@/auth", () => ({ signIn: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimit: vi.fn(async () => ({ ok: true, retryAfterMs: 0 })),
  rateLimitReset: vi.fn(),
}));

vi.mock("@/modules/users/user.service", () => ({ findLoginUserId: vi.fn(async () => null), login: vi.fn() }));
vi.mock("@/lib/auth/second-factor", () => ({ requiredSecondFactor: vi.fn(async () => null) }));

import { AuthError } from "next-auth";
import { signIn } from "@/auth";
import { rateLimit } from "@/lib/rate-limit";
import { POST } from "./route";

function loginReq(body: Record<string, unknown> = {}) {
  return new NextRequest("http://localhost:3000/api/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => vi.clearAllMocks());

describe("POST /api/v1/auth/login", () => {
  it("200 on valid credentials", async () => {
    vi.mocked(signIn).mockResolvedValue(undefined as never);
    const { status, body } = await parseJsonResponse(
      await POST(loginReq({ email: "ok@test.it", password: "pass123" })),
    );
    expect(status).toBe(200);
    expect(body.data).toEqual({ ok: true });
  });

  it("401 on invalid credentials", async () => {
    vi.mocked(signIn).mockRejectedValue(new AuthError("CredentialsSignin"));
    const { status, body } = await parseJsonResponse(
      await POST(loginReq({ email: "bad@test.it", password: "wrong" })),
    );
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("429 when rate limited", async () => {
    vi.mocked(rateLimit).mockResolvedValue({ ok: false, retryAfterMs: 60_000 });
    const { status, body } = await parseJsonResponse(
      await POST(loginReq({ email: "x@test.it", password: "y" })),
    );
    expect(status).toBe(429);
    expect(body.error).toHaveProperty("code", "TOO_MANY_REQUESTS");
  });
});
