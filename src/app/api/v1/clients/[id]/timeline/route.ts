import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getClientTimeline } from "@/modules/timeline/timeline.service";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    return jsonData(await getClientTimeline(actor, id));
  } catch (error) {
    return handleApiError(error);
  }
}
