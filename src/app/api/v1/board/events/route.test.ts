import { beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/workspaces/workspace.repository", () => ({ findById: vi.fn() }));

import { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { currentOrganizationIdOrNull } from "@/lib/organization-context";
import * as workspaceRepo from "@/modules/workspaces/workspace.repository";
import { GET } from "./route";

const utente = {
  id: "u1",
  name: "Utente",
  email: "u@test.it",
  role: Role.member,
  isActive: true,
  isServiceAccount: false,
  organizationId: "org-y",
  moduleAccess: {},
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireUser).mockResolvedValue(utente);
});

describe("GET /api/v1/board/events", () => {
  // La query di apertura è del workspace di UN'azienda: va aperta nel contesto
  // di quella dell'utente, non lasciata a ciò che la richiesta riesce a dire.
  it("cerca il workspace nell'azienda dell'utente", async () => {
    let letta: string | null = null;
    vi.mocked(workspaceRepo.findById).mockImplementation(async () => {
      letta = await currentOrganizationIdOrNull();
      return null;
    });

    const res = await GET(new NextRequest("http://test/api/v1/board/events?workspace=w1"));

    expect(res.status).toBe(404);
    expect(letta).toBe("org-y");
  });
});
