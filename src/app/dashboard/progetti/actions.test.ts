import { beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/projects/project.service", () => ({
  archiveProject: vi.fn(),
  createProject: vi.fn(),
  updateProject: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import { updateProject } from "@/modules/projects/project.service";
import { updateProjectAction } from "./actions";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireUser).mockResolvedValue(owner);
});

describe("updateProjectAction", () => {
  // Il dialog «Modifica dati» della pagina progetto non ha nome e stato (stanno
  // nell'header): un campo assente non va toccato, non svuotato.
  it("salva solo i campi presenti nel form; un campo vuoto presente resta un azzeramento", async () => {
    const fd = new FormData();
    fd.set("id", "p1");
    fd.set("clientId", "c1");
    fd.set("startDate", "");

    await updateProjectAction({}, fd);

    const data = vi.mocked(updateProject).mock.calls[0][2] as Record<string, unknown>;
    expect(data).toMatchObject({ clientId: "c1", startDate: "" });
    expect(data).not.toHaveProperty("name");
    expect(data).not.toHaveProperty("status");
  });
});
