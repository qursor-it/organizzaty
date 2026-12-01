import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonList } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createToken, listTokens } from "@/modules/api-tokens/apitoken.service";

export async function GET() {
  try {
    const actor = await requireUser();
    const tokens = await listTokens(actor);
    return jsonList(tokens, { page: 1, pageSize: tokens.length, total: tokens.length });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireUser();
    const body = await req.json().catch(() => ({}));
    const { token, record } = await createToken(actor, body);
    // Il token in chiaro è restituito una sola volta.
    return jsonData({ token, ...record }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
