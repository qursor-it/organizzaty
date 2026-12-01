import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { addTimeEntry, listTimeEntries } from "@/modules/tasks/task.service";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    return jsonData(await listTimeEntries(actor, id));
  } catch (error) {
    return handleApiError(error);
  }
}

// addTimeEntry valida `taskId` dentro il body (vedi task.schema.ts): va
// iniettato dal path.
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    await addTimeEntry(actor, { ...(body as object), taskId: id });
    return jsonData({ ok: true }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
