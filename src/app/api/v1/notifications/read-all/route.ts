import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { markAllRead } from "@/modules/notifications/notification.service";

export async function POST() {
  try {
    const actor = await requireUser();
    await markAllRead(actor);
    return jsonData({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
