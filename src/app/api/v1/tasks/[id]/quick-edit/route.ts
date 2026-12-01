import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { loadTaskQuickEditPayload } from "@/modules/tasks/task-quick-edit";

type Params = { params: Promise<{ id: string }> };

/**
 * Payload del modal di modifica rapida (task + commenti + subtask + note).
 * Consumato dalla board Kanban per aprire il modal lato client, senza il
 * round-trip RSC che rifà tutte le query della board. `id` può essere code o id.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const payload = await loadTaskQuickEditPayload(actor, id);
    if (!payload) {
      return jsonError("NOT_FOUND", "Task non trovato", 404);
    }
    return jsonData(payload);
  } catch (error) {
    return handleApiError(error);
  }
}
