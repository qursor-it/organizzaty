import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError, UnauthorizedError } from "@/lib/errors";
import { parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/users/user.service", () => ({ readSignatureContent: vi.fn() }));

import { requireUser } from "@/lib/auth";
import { readSignatureContent } from "@/modules/users/user.service";
import { GET } from "./route";

const member = {
  id: "m1",
  name: "Member",
  email: "m@test.it",
  role: Role.member,
  isActive: true,
  isServiceAccount: false, organizationId: "default-organization",
  moduleAccess: {},
};

const call = () => GET(new Request("http://x"), { params: Promise.resolve({ id: "u2" }) });

beforeEach(() => vi.clearAllMocks());

describe("GET /api/v1/users/:id/signature", () => {
  it.each([
    ["non autenticato", new UnauthorizedError(), 401, "UNAUTHORIZED"],
    ["permesso negato", new PermissionDeniedError("Accesso negato"), 403, "FORBIDDEN"],
    ["nessuna firma", new NotFoundError("Firma non trovata"), 404, "NOT_FOUND"],
  ])("%s → %i", async (_caso, error, status, code) => {
    if (error instanceof UnauthorizedError) {
      vi.mocked(requireUser).mockRejectedValue(error);
    } else {
      vi.mocked(requireUser).mockResolvedValue(member);
      vi.mocked(readSignatureContent).mockRejectedValue(error);
    }
    const res = await parseJsonResponse(await call());
    expect(res.status).toBe(status);
    expect(res.body.error).toHaveProperty("code", code);
  });

  it("serve l'immagine senza cache condivisa", async () => {
    vi.mocked(requireUser).mockResolvedValue(member);
    vi.mocked(readSignatureContent).mockResolvedValue({
      data: Buffer.from("png"),
      mimeType: "image/png",
    });
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Cache-Control")).toMatch(/^private/);
    expect(readSignatureContent).toHaveBeenCalledWith(member, "u2");
  });
});
