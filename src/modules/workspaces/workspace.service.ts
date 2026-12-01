import { NotFoundError } from "@/lib/errors";
import { transaction } from "@/lib/db";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import * as columnRepo from "@/modules/kanban-columns/kanban-column.repository";
import * as workspaceRepo from "./workspace.repository";
import {
  canCreateWorkspace,
  canDeleteWorkspace,
  canEditWorkspace,
} from "./workspace.permissions";
import {
  createWorkspaceSchema,
  deleteWorkspaceSchema,
  updateWorkspaceSchema,
} from "./workspace.schema";
import type { WorkspaceData } from "./workspace.types";

export async function listWorkspaces(
  actor: AuthUser,
  isPrivate: boolean,
): Promise<WorkspaceData[]> {
  return workspaceRepo.list(isPrivate, actor.id);
}

export async function createWorkspace(
  actor: AuthUser,
  input: unknown,
): Promise<WorkspaceData> {
  requirePermission(canCreateWorkspace(actor));
  const data = createWorkspaceSchema.parse(input);
  // Crea il workspace e semina le 5 colonne di default in un'unica transazione:
  // un workspace senza colonne non avrebbe board utilizzabile.
  return transaction(async (tx) => {
    const ws = await workspaceRepo.create(
      {
        name: data.name,
        key: data.key ?? null,
        isPrivate: data.isPrivate,
        createdById: actor.id,
      },
      tx,
    );
    await columnRepo.seedDefaults(ws.id, tx);
    return ws;
  });
}

export async function updateWorkspace(
  actor: AuthUser,
  input: unknown,
): Promise<WorkspaceData> {
  const data = updateWorkspaceSchema.parse(input);
  const ws = await workspaceRepo.findById(data.id);
  if (!ws) throw new NotFoundError("Workspace non trovato");
  requirePermission(canEditWorkspace(actor, ws), "Non puoi modificare questo workspace");
  return workspaceRepo.update(data.id, { name: data.name, key: data.key });
}

export async function deleteWorkspace(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  const data = deleteWorkspaceSchema.parse(input);
  const ws = await workspaceRepo.findById(data.id);
  if (!ws) throw new NotFoundError("Workspace non trovato");
  requirePermission(canDeleteWorkspace(actor, ws), "Non puoi eliminare questo workspace");
  await workspaceRepo.softDelete(data.id);
}
