import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { convertClientToLead } from "@/modules/leads/lead.service";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    return jsonData(await convertClientToLead(actor, id), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
