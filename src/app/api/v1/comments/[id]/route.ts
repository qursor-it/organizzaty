import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { deleteComment } from "@/modules/comments/comment.service";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    await deleteComment(actor, id);
    return jsonData({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
