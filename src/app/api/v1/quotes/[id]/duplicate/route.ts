import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { duplicateQuote } from "@/modules/quotes/quote.service";

type Params = { params: Promise<{ id: string }> };

/** Crea una copia indipendente del preventivo, sempre "draft" (v. duplicateQuote). Nessun body. */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    return jsonData(await duplicateQuote(actor, id), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
