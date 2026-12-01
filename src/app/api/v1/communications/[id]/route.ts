import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { deleteCommunication } from "@/modules/communications/communication.service";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    await deleteCommunication(actor, id);
    return jsonData({ id });
  } catch (error) {
    return handleApiError(error);
  }
}
