import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { updateProfile } from "@/modules/users/user.service";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    return jsonData(await updateProfile(actor, id, body));
  } catch (error) {
    return handleApiError(error);
  }
}
