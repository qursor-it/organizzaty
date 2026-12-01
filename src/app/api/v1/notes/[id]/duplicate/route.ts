import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { duplicateNote } from "@/modules/notes/note.service";

type Params = { params: Promise<{ id: string }> };

/** Crea una copia indipendente della nota (v. duplicateNote). Nessun body. */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    return jsonData(await duplicateNote(actor, id), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
