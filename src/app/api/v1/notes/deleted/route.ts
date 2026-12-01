import type { NextRequest } from "next/server";
import { handleApiError, jsonList } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listDeletedNotes } from "@/modules/notes/note.service";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const sp = req.nextUrl.searchParams;
    const result = await listDeletedNotes(actor, {
      page: sp.get("page") ?? undefined,
      pageSize: sp.get("pageSize") ?? undefined,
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
