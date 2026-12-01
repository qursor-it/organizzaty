import type { NextRequest } from "next/server";
import { handleApiError, jsonList } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listNotifications } from "@/modules/notifications/notification.service";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const sp = req.nextUrl.searchParams;
    const { items, total, page, pageSize } = await listNotifications(actor, {
      unreadOnly: sp.get("unreadOnly") ?? undefined,
      page: sp.get("page") ?? undefined,
      pageSize: sp.get("pageSize") ?? undefined,
    });
    return jsonList(items, { page, pageSize, total });
  } catch (error) {
    return handleApiError(error);
  }
}
