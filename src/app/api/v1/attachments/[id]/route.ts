import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { deleteAttachment } from "@/modules/attachments/attachment.service";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    return jsonData(await deleteAttachment(actor, id));
  } catch (error) {
    return handleApiError(error);
  }
}
