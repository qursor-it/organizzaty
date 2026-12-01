import { type NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { syncEmailAccount } from "@/modules/email-accounts/email-account.service";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const result = await syncEmailAccount(actor, id);
    return jsonData(result);
  } catch (error) {
    return handleApiError(error);
  }
}
