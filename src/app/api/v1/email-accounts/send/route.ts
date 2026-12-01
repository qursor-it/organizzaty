import { type NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { sendEmail } from "@/modules/email-accounts/email-account.service";

export async function POST(req: NextRequest) {
  try {
    const actor = await requireUser();
    const body = await req.json().catch(() => ({}));
    const result = await sendEmail(actor, body);
    return jsonData(result, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
