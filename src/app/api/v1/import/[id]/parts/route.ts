import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { presignImportPart } from "@/modules/imports/import.service";

/** Come caricare una parte: link firmato (S3) oppure la rotta dell'app (disco). */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser();
    const { id } = await ctx.params;
    const body = (await req.json().catch(() => ({}))) as { partNumber?: unknown };
    const partNumber = Number(body.partNumber);
    const presigned = await presignImportPart(actor, id, partNumber);
    if (presigned) return jsonData(presigned);
    return jsonData({ url: `/api/v1/import/${id}/parts/${partNumber}`, method: "PUT" });
  } catch (error) {
    return handleApiError(error);
  }
}
