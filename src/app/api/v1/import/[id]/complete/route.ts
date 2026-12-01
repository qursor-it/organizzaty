import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { completeImportUpload } from "@/modules/imports/import.service";
import type { MultipartPart } from "@/lib/storage/multipart";

/** Chiude il caricamento: { parts: [{ partNumber, etag }] }. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser();
    const { id } = await ctx.params;
    const body = (await req.json().catch(() => ({}))) as { parts?: MultipartPart[] };
    return jsonData({ job: await completeImportUpload(actor, id, body.parts as MultipartPart[]) });
  } catch (error) {
    return handleApiError(error);
  }
}
