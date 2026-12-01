import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { removeContact } from "@/modules/clients/client.service";

type Params = { params: Promise<{ id: string; contactId: string }> };

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { contactId } = await params;
    return jsonData(await removeContact(actor, contactId));
  } catch (error) {
    return handleApiError(error);
  }
}
