"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import {
  createWorkspace,
  deleteWorkspace,
  updateWorkspace,
} from "@/modules/workspaces/workspace.service";

export interface WorkspaceActionState {
  error?: string;
  success?: string;
  workspaceId?: string;
}

// Nessun revalidatePath qui: tutte queste action passano da `useFormAction`,
// che al successo fa `router.refresh()` lato client (fuori dal pending del
// bottone). Vedi use-form-action.ts.

export async function createWorkspaceAction(
  _prev: WorkspaceActionState,
  formData: FormData,
): Promise<WorkspaceActionState> {
  try {
    const actor = await requireUser();
    const ws = await createWorkspace(actor, {
      name: formData.get("name"),
      key: formData.get("key"),
      isPrivate: formData.get("isPrivate"),
    });
    return { success: "Workspace creato", workspaceId: ws.id };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function updateWorkspaceAction(
  _prev: WorkspaceActionState,
  formData: FormData,
): Promise<WorkspaceActionState> {
  try {
    const actor = await requireUser();
    await updateWorkspace(actor, {
      id: formData.get("id"),
      name: formData.get("name"),
      key: formData.get("key"),
    });
    return { success: "Workspace rinominato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function deleteWorkspaceAction(
  _prev: WorkspaceActionState,
  formData: FormData,
): Promise<WorkspaceActionState> {
  try {
    const actor = await requireUser();
    await deleteWorkspace(actor, { id: formData.get("id") });
    return { success: "Workspace eliminato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}
