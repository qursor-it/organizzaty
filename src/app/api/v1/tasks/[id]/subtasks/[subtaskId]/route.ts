import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { deleteSubtask, updateSubtask } from "@/modules/tasks/task.service";

type Params = { params: Promise<{ id: string; subtaskId: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { subtaskId } = await params;
    const body = await req.json().catch(() => ({}));
    return jsonData(await updateSubtask(actor, subtaskId, body));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { subtaskId } = await params;
    await deleteSubtask(actor, subtaskId);
    return jsonData({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
