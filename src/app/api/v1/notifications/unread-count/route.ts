import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { unreadCount } from "@/modules/notifications/notification.service";

export async function GET() {
  try {
    const actor = await requireUser();
    const count = await unreadCount(actor);
    return jsonData({ count });
  } catch (error) {
    return handleApiError(error);
  }
}
