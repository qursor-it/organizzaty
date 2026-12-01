import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonList } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { addLeadContact, listLeadContacts } from "@/modules/leads/lead.service";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const items = await listLeadContacts(actor, id);
    return jsonList(items, { page: 1, pageSize: items.length, total: items.length });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    return jsonData(await addLeadContact(actor, id, body), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
