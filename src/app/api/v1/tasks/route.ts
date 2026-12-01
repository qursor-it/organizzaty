import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonList } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createTask, listTasks } from "@/modules/tasks/task.service";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const sp = req.nextUrl.searchParams;
    const result = await listTasks(actor, {
      page: sp.get("page") ?? undefined,
      pageSize: sp.get("pageSize") ?? undefined,
      status: sp.get("status") ?? undefined,
      priority: sp.get("priority") ?? undefined,
      assignedToId: sp.get("assignedToId") ?? undefined,
      projectId: sp.get("projectId") ?? undefined,
      clientId: sp.get("clientId") ?? undefined,
      search: sp.get("search") ?? undefined,
    });
    return jsonList(result.items, {
      page: result.page,
      pageSize: result.pageSize,
      total: result.total,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireUser();
    const body = await req.json().catch(() => ({}));
    return jsonData(await createTask(actor, body), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
