import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonList } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createNote, listNotes } from "@/modules/notes/note.service";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const sp = req.nextUrl.searchParams;
    const result = await listNotes(actor, {
      page: sp.get("page") ?? undefined,
      pageSize: sp.get("pageSize") ?? undefined,
      clientId: sp.get("clientId") ?? undefined,
      leadId: sp.get("leadId") ?? undefined,
      projectId: sp.get("projectId") ?? undefined,
      taskId: sp.get("taskId") ?? undefined,
      quoteId: sp.get("quoteId") ?? undefined,
      invoiceId: sp.get("invoiceId") ?? undefined,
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
    return jsonData(await createNote(actor, body), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
