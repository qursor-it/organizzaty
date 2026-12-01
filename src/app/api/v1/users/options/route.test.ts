import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { PermissionDeniedError, UnauthorizedError } from "@/lib/errors";
import { parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/users/user.service", () => ({ listUserOptions: vi.fn() }));

import { requireUser } from "@/lib/auth";
import { listUserOptions } from "@/modules/users/user.service";
import { GET } from "./route";

const owner = {
  id: "o1",
  name: "Owner",
  email: "o@test.it",
  role: Role.owner,
  isActive: true,
  isServiceAccount: false, organizationId: "default-organization",
  moduleAccess: {},
};

beforeEach(() => vi.clearAllMocks());

describe("GET /api/v1/users/options", () => {
  it("401 when unauthenticated", async () => {
    vi.mocked(requireUser).mockRejectedValue(new UnauthorizedError());
    const { status, body } = await parseJsonResponse(await GET());
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("403 when the actor is not allowed (permesso negato)", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(listUserOptions).mockRejectedValue(new PermissionDeniedError("Accesso negato"));
    const { status, body } = await parseJsonResponse(await GET());
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("200 with { data: [{id,label}] } — id/name rimappati in id/label", async () => {
    vi.mocked(requireUser).mockResolvedValue(owner);
    vi.mocked(listUserOptions).mockResolvedValue([
      { id: "u1", name: "Mario Rossi", googleCalendarEmail: null },
      { id: "u2", name: "Anna Verdi", googleCalendarEmail: "anna@test.it" },
    ]);
    const { status, body } = await parseJsonResponse(await GET());
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toEqual([
      { id: "u1", label: "Mario Rossi" },
      { id: "u2", label: "Anna Verdi" },
    ]);
  });
});
