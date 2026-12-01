import { beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));

import { requireUser } from "@/lib/auth";
import { verifyCollabTicket } from "@/lib/auth/session";
import { GET } from "./route";

const SECRET = "test-secret-ticket";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AUTH_SECRET", SECRET);
});

describe("GET /api/v1/collab/ticket", () => {
  it("il ticket porta l'azienda dell'utente che lo chiede", async () => {
    vi.mocked(requireUser).mockResolvedValue({
      id: "u1", name: "Utente", email: "u@test.it", role: Role.member, isActive: true,
      isServiceAccount: false, organizationId: "org-b", moduleAccess: {},
    });

    const res = await GET();
    const { data } = (await res.json()) as { data: { ticket: string } };

    expect(verifyCollabTicket(data.ticket, SECRET)).toMatchObject({ userId: "u1", organizationId: "org-b" });
  });
});
