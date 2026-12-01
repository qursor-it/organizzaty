import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { findOrCreateTag } from "@/modules/tags/tag.service";

export async function POST(req: NextRequest) {
  try {
    const actor = await requireUser();
    const body = (await req.json().catch(() => ({}))) as { name?: string };
    return jsonData(await findOrCreateTag(actor, body.name ?? ""));
  } catch (error) {
    return handleApiError(error);
  }
}
