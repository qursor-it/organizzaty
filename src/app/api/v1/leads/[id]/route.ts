import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  deleteLead,
  getLead,
  updateLead,
} from "@/modules/leads/lead.service";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    return jsonData(await getLead(actor, id));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    return jsonData(await updateLead(actor, id, body));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    return jsonData(await deleteLead(actor, id));
  } catch (error) {
    return handleApiError(error);
  }
}
