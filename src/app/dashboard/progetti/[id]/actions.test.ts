import { beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/tasks/task.service", () => ({
  createTask: vi.fn(),
  listProjectTasks: vi.fn(),
  updateTask: vi.fn(),
}));
vi.mock("@/modules/projects/project.service", () => ({ updateProject: vi.fn() }));

import { requireUser } from "@/lib/auth";
import { createTask } from "@/modules/tasks/task.service";
import { createProjectTaskAction } from "./actions";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireUser).mockResolvedValue(owner);
});

describe("createProjectTaskAction", () => {
  // Senza workspace il task non sta su nessuna board: «Apri in kanban» non lo
  // mostrerebbe.
  it("il task nasce nel workspace scelto, col progetto e il suo cliente", async () => {
    const fd = new FormData();
    fd.set("title", "Integrazione API");
    fd.set("projectId", "p1");
    fd.set("clientId", "c1");
    fd.set("workspaceId", "w1");
    fd.set("dueDate", "2026-09-30");

    await createProjectTaskAction({}, fd);

    expect(createTask).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ projectId: "p1", clientId: "c1", workspaceId: "w1", dueDate: "2026-09-30" }),
    );
  });
});
