import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { markRead } from "@/modules/notifications/notification.service";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    await markRead(actor, { id });
    return jsonData({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
