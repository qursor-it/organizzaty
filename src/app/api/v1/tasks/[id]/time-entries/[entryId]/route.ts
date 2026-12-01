import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { deleteTimeEntry } from "@/modules/tasks/task.service";

type Params = { params: Promise<{ id: string; entryId: string }> };

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { entryId } = await params;
    await deleteTimeEntry(actor, entryId);
    return jsonData({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
