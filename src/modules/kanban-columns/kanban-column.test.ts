import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role, TaskStatus } from "@/generated/prisma/client";
import {
  NotFoundError,
  PermissionDeniedError,
  ValidationError,
} from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./kanban-column.repository");
vi.mock("@/modules/workspaces/workspace.repository");
vi.mock("@/lib/collab/publish", () => ({ publishBoardChange: vi.fn() }));

import * as columnRepo from "./kanban-column.repository";
import * as workspaceRepo from "@/modules/workspaces/workspace.repository";
import { publishBoardChange } from "@/lib/collab/publish";
import {
  createColumn,
  deleteColumn,
  listColumns,
  renameColumn,
  reorderColumns,
  restoreColumn,
  setColumnCompletion,
} from "./kanban-column.service";
import type { KanbanColumnData } from "./kanban-column.types";
import type { WorkspaceData } from "@/modules/workspaces/workspace.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function workspace(over: Partial<WorkspaceData> = {}): WorkspaceData {
  return {
    id: "w1",
    name: "Workspace",
    key: "WS",
    taskCount: 0,
    isPrivate: false,
    createdById: "o1",
    sortOrder: 0,
    createdAt: new Date(),
    ...over,
  };
}

function column(over: Partial<KanbanColumnData> = {}): KanbanColumnData {
  return {
    id: "c1",
    workspaceId: "w1",
    name: "Da fare",
    sortOrder: 0,
    status: TaskStatus.todo,
    isCompletion: false,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("deleteColumn", () => {
  it("elimina la colonna e ritorna lo snapshot necessario per l'undo", async () => {
    const ws = workspace();
    const col = column({ id: "c1", status: TaskStatus.todo });
    const remaining = column({ id: "c2", status: TaskStatus.in_progress });
    vi.mocked(columnRepo.findById).mockResolvedValue(col);
    vi.mocked(workspaceRepo.findById).mockResolvedValue(ws);
    vi.mocked(columnRepo.countActive).mockResolvedValue(2);
    vi.mocked(columnRepo.list).mockResolvedValue([col, remaining]);
    vi.mocked(columnRepo.taskIdsInColumn).mockResolvedValue(["t1", "t2"]);
    vi.mocked(columnRepo.softDeleteAndReassign).mockResolvedValue(undefined);

    const result = await deleteColumn(owner, { id: "c1" });

    expect(result).toEqual({
      restore: {
        id: "c1",
        workspaceId: "w1",
        taskIds: ["t1", "t2"],
        status: TaskStatus.todo,
      },
    });
    expect(columnRepo.softDeleteAndReassign).toHaveBeenCalledWith("c1", {
      id: "c2",
      status: TaskStatus.in_progress,
    });
  });

  it("blocca l'eliminazione dell'ultima colonna del workspace", async () => {
    const ws = workspace();
    const col = column({ id: "c1" });
    vi.mocked(columnRepo.findById).mockResolvedValue(col);
    vi.mocked(workspaceRepo.findById).mockResolvedValue(ws);
    vi.mocked(columnRepo.countActive).mockResolvedValue(1);

    await expect(deleteColumn(owner, { id: "c1" })).rejects.toThrow(ValidationError);
    expect(columnRepo.softDeleteAndReassign).not.toHaveBeenCalled();
  });

  it("nega l'operazione a chi non ha permesso di modificare il workspace", async () => {
    const ws = workspace({ createdById: "o1", isPrivate: true });
    const col = column({ id: "c1" });
    vi.mocked(columnRepo.findById).mockResolvedValue(col);
    vi.mocked(workspaceRepo.findById).mockResolvedValue(ws);

    await expect(deleteColumn(member, { id: "c1" })).rejects.toThrow(
      PermissionDeniedError,
    );
  });
});

describe("restoreColumn", () => {
  it("ripristina la colonna e riassegna i task allo status originale", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(workspace({ id: "w1" }));
    vi.mocked(columnRepo.restoreAndReassign).mockResolvedValue(undefined);

    await restoreColumn(owner, {
      id: "c1",
      workspaceId: "w1",
      taskIds: ["t1", "t2"],
      status: TaskStatus.todo,
    });

    expect(columnRepo.restoreAndReassign).toHaveBeenCalledWith(
      "c1",
      ["t1", "t2"],
      TaskStatus.todo,
    );
  });

  it("nega il ripristino a chi non ha permesso sul workspace", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(
      workspace({ id: "w1", createdById: "o1", isPrivate: true }),
    );

    await expect(
      restoreColumn(member, {
        id: "c1",
        workspaceId: "w1",
        taskIds: ["t1"],
        status: TaskStatus.todo,
      }),
    ).rejects.toThrow(PermissionDeniedError);
    expect(columnRepo.restoreAndReassign).not.toHaveBeenCalled();
  });
});

describe("listColumns", () => {
  it("delega al repository per il workspace richiesto", async () => {
    vi.mocked(columnRepo.list).mockResolvedValue([column()]);
    await expect(listColumns("w1")).resolves.toHaveLength(1);
    expect(columnRepo.list).toHaveBeenCalledWith("w1");
  });
});

describe("createColumn", () => {
  it("nome vuoto rifiutato prima di ogni accesso al workspace", async () => {
    await expect(
      createColumn(owner, { workspaceId: "w1", name: "   " }),
    ).rejects.toThrow();
    expect(workspaceRepo.findById).not.toHaveBeenCalled();
  });

  it("workspace inesistente → NotFound", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(null);
    await expect(
      createColumn(owner, { workspaceId: "x", name: "Nuova" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(columnRepo.create).not.toHaveBeenCalled();
  });

  it("workspace privato altrui: un member non può aggiungere colonne", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(
      workspace({ isPrivate: true, createdById: "o1" }),
    );
    await expect(
      createColumn(member, { workspaceId: "w1", name: "Nuova" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(columnRepo.create).not.toHaveBeenCalled();
  });

  it("crea la colonna e notifica le board aperte", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(workspace());
    vi.mocked(columnRepo.create).mockResolvedValue(column({ name: "Nuova" }));
    const col = await createColumn(owner, { workspaceId: "w1", name: "  Nuova  " });
    // Il nome viene normalizzato dallo schema (trim) prima di arrivare al repo.
    expect(columnRepo.create).toHaveBeenCalledWith("w1", "Nuova");
    expect(publishBoardChange).toHaveBeenCalledWith("w1");
    expect(col.name).toBe("Nuova");
  });
});

describe("renameColumn", () => {
  it("colonna inesistente → NotFound (guardia condivisa requireColumnManage, usata anche da setColumnCompletion)", async () => {
    vi.mocked(columnRepo.findById).mockResolvedValue(null);
    await expect(
      renameColumn(owner, { id: "x", name: "Nuovo" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      setColumnCompletion(owner, { id: "x", isCompletion: true }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(columnRepo.setStatus).not.toHaveBeenCalled();
  });

  it("permesso valutato sul workspace della colonna, non sulla colonna", async () => {
    vi.mocked(columnRepo.findById).mockResolvedValue(column({ workspaceId: "w9" }));
    vi.mocked(workspaceRepo.findById).mockResolvedValue(
      workspace({ id: "w9", isPrivate: true, createdById: "o1" }),
    );
    await expect(
      renameColumn(member, { id: "c1", name: "Nuovo" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(workspaceRepo.findById).toHaveBeenCalledWith("w9");
    expect(columnRepo.rename).not.toHaveBeenCalled();
  });

  it("rinomina e notifica il workspace della colonna", async () => {
    vi.mocked(columnRepo.findById).mockResolvedValue(column({ workspaceId: "w9" }));
    vi.mocked(workspaceRepo.findById).mockResolvedValue(workspace({ id: "w9" }));
    vi.mocked(columnRepo.rename).mockResolvedValue(column({ name: "Rinominata" }));
    await renameColumn(owner, { id: "c1", name: "Rinominata" });
    expect(columnRepo.rename).toHaveBeenCalledWith("c1", "Rinominata");
    expect(publishBoardChange).toHaveBeenCalledWith("w9");
  });
});

describe("reorderColumns", () => {
  it("un id non appartenente al workspace fa fallire tutto il riordino", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(workspace());
    vi.mocked(columnRepo.list).mockResolvedValue([column({ id: "c1" })]);
    await expect(
      reorderColumns(owner, { workspaceId: "w1", orderedIds: ["c1", "fantasma"] }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(columnRepo.reorder).not.toHaveBeenCalled();
  });

  it("una colonna eliminata nel frattempo blocca il riordino (niente ordine corrotto)", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(workspace());
    vi.mocked(columnRepo.list).mockResolvedValue([column({ id: "c1" })]);
    await expect(
      reorderColumns(owner, { workspaceId: "w1", orderedIds: ["c1", "c2"] }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("elenco vuoto è ammesso e non tocca nulla di invalido", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(workspace());
    vi.mocked(columnRepo.list).mockResolvedValue([column({ id: "c1" })]);
    await reorderColumns(owner, { workspaceId: "w1", orderedIds: [] });
    expect(columnRepo.reorder).toHaveBeenCalledWith([]);
  });

  it("oltre 50 colonne l'input è rifiutato", async () => {
    await expect(
      reorderColumns(owner, {
        workspaceId: "w1",
        orderedIds: Array.from({ length: 51 }, (_, i) => `c${i}`),
      }),
    ).rejects.toThrow();
  });

  it("ordine valido: riordina e notifica", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(workspace());
    vi.mocked(columnRepo.list).mockResolvedValue([
      column({ id: "c1" }),
      column({ id: "c2" }),
    ]);
    await reorderColumns(owner, { workspaceId: "w1", orderedIds: ["c2", "c1"] });
    expect(columnRepo.reorder).toHaveBeenCalledWith(["c2", "c1"]);
    expect(publishBoardChange).toHaveBeenCalledWith("w1");
  });

  it("workspace privato altrui: riordino negato al member", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(
      workspace({ isPrivate: true, createdById: "o1" }),
    );
    await expect(
      reorderColumns(member, { workspaceId: "w1", orderedIds: [] }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("setColumnCompletion", () => {
  it("marcandola di completamento i task passano a 'done'", async () => {
    vi.mocked(columnRepo.findById).mockResolvedValue(column({ workspaceId: "w1" }));
    vi.mocked(workspaceRepo.findById).mockResolvedValue(workspace());
    await setColumnCompletion(owner, { id: "c1", isCompletion: true });
    expect(columnRepo.setStatus).toHaveBeenCalledWith("c1", TaskStatus.done);
    expect(publishBoardChange).toHaveBeenCalledWith("w1");
  });

  it("smarcandola i task tornano 'in_progress'", async () => {
    vi.mocked(columnRepo.findById).mockResolvedValue(column({ workspaceId: "w1" }));
    vi.mocked(workspaceRepo.findById).mockResolvedValue(workspace());
    await setColumnCompletion(owner, { id: "c1", isCompletion: false });
    expect(columnRepo.setStatus).toHaveBeenCalledWith("c1", TaskStatus.in_progress);
  });

  // "colonna inesistente → NotFound" per setColumnCompletion è coperto in
  // describe("renameColumn"), in fusione con lo stesso caso (guardia
  // condivisa requireColumnManage).
});
