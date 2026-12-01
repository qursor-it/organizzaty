import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./workspace.repository");
vi.mock("@/modules/kanban-columns/kanban-column.repository");
// $transaction esegue subito il callback passando il mock stesso come tx.
vi.mock("@/lib/db", () => {
  const prisma = {
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  return { prisma, transaction: prisma.$transaction };
});

import * as workspaceRepo from "./workspace.repository";
import * as columnRepo from "@/modules/kanban-columns/kanban-column.repository";
import {
  createWorkspace,
  deleteWorkspace,
  listWorkspaces,
  updateWorkspace,
} from "./workspace.service";
import type { WorkspaceData } from "./workspace.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const creator: AuthUser = { id: "m1", role: Role.member, isActive: true };
const other: AuthUser = { id: "m2", role: Role.member, isActive: true };

function workspace(over: Partial<WorkspaceData> = {}): WorkspaceData {
  return {
    id: "w1",
    name: "Prodotto",
    key: "PRD",
    taskCount: 0,
    isPrivate: false,
    createdById: creator.id,
    sortOrder: 0,
    createdAt: new Date("2026-01-15T12:00:00.000Z"),
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(workspaceRepo.create).mockResolvedValue(workspace());
  vi.mocked(workspaceRepo.update).mockResolvedValue(workspace({ name: "Nuovo" }));
});

describe("listWorkspaces", () => {
  it("i privati sono chiesti al repository per l'attore corrente (mai quelli altrui)", async () => {
    vi.mocked(workspaceRepo.list).mockResolvedValue([]);
    await listWorkspaces(creator, true);
    expect(workspaceRepo.list).toHaveBeenCalledWith(true, creator.id);
  });

  it("i pubblici sono chiesti come tali", async () => {
    vi.mocked(workspaceRepo.list).mockResolvedValue([workspace()]);
    const rows = await listWorkspaces(creator, false);
    expect(workspaceRepo.list).toHaveBeenCalledWith(false, creator.id);
    expect(rows).toHaveLength(1);
  });
});

describe("createWorkspace", () => {
  it("chi non ha 'write' sul modulo non può creare", async () => {
    const readOnly: AuthUser = { ...other, moduleAccess: { workspaces: "read" } };
    await expect(createWorkspace(readOnly, { name: "X" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(workspaceRepo.create).not.toHaveBeenCalled();
  });

  it("crea il workspace a nome dell'attore e semina le colonne di default", async () => {
    const ws = await createWorkspace(creator, { name: "Prodotto", key: "prd" });
    expect(workspaceRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Prodotto",
        key: "PRD", // normalizzata in maiuscolo dallo schema
        isPrivate: false,
        createdById: creator.id,
      }),
      expect.anything(),
    );
    // Un workspace senza colonne non avrebbe una board utilizzabile.
    expect(columnRepo.seedDefaults).toHaveBeenCalledWith(ws.id, expect.anything());
  });

  it("il prefisso TASK è riservato ai codici di riserva dei task", async () => {
    await expect(createWorkspace(creator, { name: "X", key: "task" })).rejects.toThrow();
    expect(workspaceRepo.create).not.toHaveBeenCalled();
  });

  it("isPrivate arriva come 'on' dal form e viene interpretato come true", async () => {
    await createWorkspace(creator, { name: "Mio", isPrivate: "on" });
    expect(workspaceRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ isPrivate: true }),
      expect.anything(),
    );
  });
});

describe("updateWorkspace", () => {
  it("workspace inesistente → NotFound", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(null);
    await expect(
      updateWorkspace(creator, { id: "x", name: "Nuovo" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("workspace privato altrui: un member non può modificarlo", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(
      workspace({ isPrivate: true, createdById: creator.id }),
    );
    await expect(
      updateWorkspace(other, { id: "w1", name: "Nuovo" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(workspaceRepo.update).not.toHaveBeenCalled();
  });

  it("il creatore modifica il proprio workspace privato", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(
      workspace({ isPrivate: true, createdById: creator.id }),
    );
    await updateWorkspace(creator, { id: "w1", name: "Nuovo", key: "NEW" });
    expect(workspaceRepo.update).toHaveBeenCalledWith("w1", {
      name: "Nuovo",
      key: "NEW",
    });
  });

  it("owner modifica anche il workspace privato altrui (bypass manage)", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(
      workspace({ isPrivate: true, createdById: creator.id }),
    );
    await expect(
      updateWorkspace(owner, { id: "w1", name: "Nuovo" }),
    ).resolves.toBeTruthy();
  });
});

describe("deleteWorkspace", () => {
  it("workspace inesistente → NotFound", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(null);
    await expect(deleteWorkspace(creator, { id: "x" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("un member non creatore non può eliminare", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(workspace());
    await expect(deleteWorkspace(other, { id: "w1" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(workspaceRepo.softDelete).not.toHaveBeenCalled();
  });

  it("il creatore elimina (soft delete)", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(workspace());
    await deleteWorkspace(creator, { id: "w1" });
    expect(workspaceRepo.softDelete).toHaveBeenCalledWith("w1");
  });

  it("owner elimina il workspace altrui", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(workspace());
    await deleteWorkspace(owner, { id: "w1" });
    expect(workspaceRepo.softDelete).toHaveBeenCalledWith("w1");
  });
});
