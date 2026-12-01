import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listPersonalBoardTasks } from "@/modules/tasks/task.service";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const workspaceId = req.nextUrl.searchParams.get("workspaceId") ?? "";
    return jsonData(await listPersonalBoardTasks(actor, workspaceId));
  } catch (error) {
    return handleApiError(error);
  }
}
