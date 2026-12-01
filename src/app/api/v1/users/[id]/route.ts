import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { updateUser } from "@/modules/users/user.service";

type Params = { params: Promise<{ id: string }> };

// updateUser valida `userId` dentro il body (vedi user.schema.ts): va
// iniettato dal path.
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    return jsonData(await updateUser(actor, { ...(body as object), userId: id }));
  } catch (error) {
    return handleApiError(error);
  }
}
