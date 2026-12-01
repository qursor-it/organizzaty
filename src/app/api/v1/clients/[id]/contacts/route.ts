import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { addContact } from "@/modules/clients/client.service";

type Params = { params: Promise<{ id: string }> };

// addContact valida `clientId` dentro il body (vedi client.schema.ts): va
// iniettato dal path.
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    return jsonData(await addContact(actor, { ...(body as object), clientId: id }), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
