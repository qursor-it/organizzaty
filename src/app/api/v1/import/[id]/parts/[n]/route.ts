import { Readable } from "node:stream";
import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { ValidationError } from "@/lib/errors";
import { MAX_PART_BYTES } from "@/lib/storage/multipart";
import { uploadImportPart } from "@/modules/imports/import.service";

/** Carica una parte sul disco (solo senza S3). Il tetto si controlla sull'header PRIMA di leggere il corpo. */
export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string; n: string }> }) {
  try {
    const actor = await requireUser();
    const { id, n } = await ctx.params;
    const header = req.headers.get("content-length");
    const length = Number(header);
    if (!header || !Number.isFinite(length) || length < 0) {
      return jsonError("VALIDATION_ERROR", "Manca la dimensione della parte (Content-Length)", 411);
    }
    if (length > MAX_PART_BYTES) {
      return jsonError("VALIDATION_ERROR", "La parte è troppo grande: il massimo è 128 MB", 413);
    }
    if (!req.body) throw new ValidationError("Parte mancante");
    const result = await uploadImportPart(actor, id, Number(n), Readable.fromWeb(req.body as never));
    return jsonData(result);
  } catch (error) {
    return handleApiError(error);
  }
}
