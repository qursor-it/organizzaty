import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import {
  NotFoundError,
  PermissionDeniedError,
  UnauthorizedError,
  ValidationError,
} from "@/lib/errors";
import { rateLimitReset } from "@/lib/rate-limit";
import { parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
// Mock parziale: `importDocument` è finto (il service ha i suoi test), ma
// `consumeImportRateLimit` resta quello vero — il bucket dell'import è condiviso
// con il tool MCP e il test del 429 deve provare il limite reale, non un doppio.
vi.mock("@/modules/doc-import/doc-import.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/doc-import/doc-import.service")>()),
  importDocument: vi.fn(),
}));

import { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { importDocument } from "@/modules/doc-import/doc-import.service";
import { POST } from "./route";

const owner = {
  id: "o1",
  name: "Owner",
  email: "o@test.it",
  role: Role.owner,
  isActive: true,
  isServiceAccount: false, organizationId: "default-organization",
  moduleAccess: {},
};

function request(body: unknown = {}): NextRequest {
  return new NextRequest("http://test/api/v1/import/documents", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  await rateLimitReset("doc-import:o1");
});

describe("POST /api/v1/import/documents", () => {
  it("401 se non autenticato", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const { status, body } = await parseJsonResponse(await POST(request()));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("400 su input non valido", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(importDocument).mockRejectedValue(new ValidationError("Contratto non valido"));
    const { status, body } = await parseJsonResponse(await POST(request({})));
    expect(status).toBe(400);
    expect(body.error).toHaveProperty("code", "VALIDATION_ERROR");
  });

  it("403 se il permesso è negato", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(importDocument).mockRejectedValue(new PermissionDeniedError("Accesso negato"));
    const { status, body } = await parseJsonResponse(await POST(request()));
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("404 se un riferimento non esiste", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(importDocument).mockRejectedValue(new NotFoundError("Workspace non trovato"));
    const { status, body } = await parseJsonResponse(await POST(request()));
    expect(status).toBe(404);
    expect(body.error).toHaveProperty("code", "NOT_FOUND");
  });

  it("429 oltre il rate limit, con Retry-After", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(importDocument).mockResolvedValue({} as never);
    for (let i = 0; i < 10; i += 1) {
      const { status } = await parseJsonResponse(await POST(request()));
      expect(status).toBe(200);
    }
    const res = await POST(request());
    const { status } = await parseJsonResponse(res);
    expect(status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
  });
});
