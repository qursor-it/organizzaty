import type { NextRequest } from "next/server";
import { handleApiError, jsonList } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listAuditLogs } from "@/modules/audit/audit.service";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const sp = req.nextUrl.searchParams;
    const result = await listAuditLogs(actor, {
      page: sp.get("page") ?? undefined,
      pageSize: sp.get("pageSize") ?? undefined,
      entityType: sp.get("entityType") ?? undefined,
      entityId: sp.get("entityId") ?? undefined,
      action: sp.get("action") ?? undefined,
      userId: sp.get("userId") ?? undefined,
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
