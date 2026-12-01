import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { deleteWorkspace, updateWorkspace } from "@/modules/workspaces/workspace.service";

type Params = { params: Promise<{ id: string }> };

// updateWorkspace/deleteWorkspace validano `id` dentro il body (vedi
// workspace.schema.ts), non come parametro separato: va iniettato qui.

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    return jsonData(await updateWorkspace(actor, { ...(body as object), id }));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    await deleteWorkspace(actor, { id });
    return jsonData({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
