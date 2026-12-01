import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { removeLeadContact } from "@/modules/leads/lead.service";

type Params = { params: Promise<{ id: string; contactId: string }> };

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { contactId } = await params;
    return jsonData(await removeLeadContact(actor, contactId));
  } catch (error) {
    return handleApiError(error);
  }
}
