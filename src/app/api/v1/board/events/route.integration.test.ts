import { vi } from "vitest";
import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";

/**
 * Un utente di B che chiede lo stream del workspace di A riceve 404 (A4,
 * task 4): il workspace si cerca nell'azienda dell'utente, quindi per B non
 * esiste. Il repository è quello vero; si finge solo `requireUser`.
 */
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));

import { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { GET } from "./route";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

const orgIds: string[] = [];
const workspaceIds: string[] = [];

afterEach(async () => {
  await platformDb.kanbanWorkspace.deleteMany({ where: { id: { in: workspaceIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  workspaceIds.length = 0;
  orgIds.length = 0;
});

const utente = (organizationId: string) => ({
  id: "u-zinteg",
  name: "Utente",
  email: "u@test.local",
  role: Role.owner,
  isActive: true,
  isServiceAccount: false,
  organizationId,
  moduleAccess: {},
});

async function conWorkspace(nome: string) {
  const org = await createTestOrganization({ data: { name: `ZIntegTest Board ${nome}` } });
  orgIds.push(org.id);
  const ws = await platformDb.kanbanWorkspace.create({
    data: { organizationId: org.id, name: `ZIntegTest ws ${nome}`, createdById: "u-zinteg" },
  });
  workspaceIds.push(ws.id);
  return { organizationId: org.id, workspaceId: ws.id };
}

describe("GET /api/v1/board/events tra aziende", () => {
  it("lo stream del workspace di A, chiesto da un utente di B, è 404", async () => {
    const a = await conWorkspace("A");
    const b = await conWorkspace("B");
    vi.mocked(requireUser).mockResolvedValue(utente(b.organizationId));

    const res = await GET(new NextRequest(`http://test/api/v1/board/events?workspace=${a.workspaceId}`));

    expect(res.status).toBe(404);
  });

  it("lo stesso utente apre lo stream del workspace della sua azienda", async () => {
    const b = await conWorkspace("B");
    vi.mocked(requireUser).mockResolvedValue(utente(b.organizationId));

    const res = await GET(new NextRequest(`http://test/api/v1/board/events?workspace=${b.workspaceId}`));

    expect(res.status).toBe(200);
    await res.body?.cancel();
  });
});
