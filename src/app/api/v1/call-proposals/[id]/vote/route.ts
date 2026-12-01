import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { voteOnSlot } from "@/modules/call-proposals/call-proposal.service";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    await voteOnSlot(actor, id, body);
    return jsonData({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
