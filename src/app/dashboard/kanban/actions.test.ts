import { beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError } from "@/lib/errors";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/tasks/task.service", () => ({
  archiveTask: vi.fn(),
  archiveTaskManually: vi.fn(),
  createTask: vi.fn(),
  reorderBoardTasks: vi.fn(),
  restoreTask: vi.fn(),
  unarchiveTask: vi.fn(),
  updateTask: vi.fn(),
}));

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { updateTask } from "@/modules/tasks/task.service";
import { moveTaskWorkspaceAction } from "./actions";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireUser).mockResolvedValue(owner);
});

describe("moveTaskWorkspaceAction", () => {
  // BOARD-44: la board di destinazione è già prefetchata dal tab; senza
  // invalidazione, aprendola il task spostato non c'è fino a un refresh.
  it("dopo lo spostamento invalida le board", async () => {
    const res = await moveTaskWorkspaceAction("t1", "w2");

    expect(res).toEqual({ ok: true });
    expect(updateTask).toHaveBeenCalledWith(owner, "t1", { workspaceId: "w2" });
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard/kanban");
  });

  it("se lo spostamento fallisce non invalida nulla e riporta l'errore", async () => {
    vi.mocked(updateTask).mockRejectedValue(new NotFoundError("Task non trovato"));

    const res = await moveTaskWorkspaceAction("t1", "w2");

    expect(res).toEqual({ ok: false, error: "Task non trovato" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
