import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { NotFoundError } from "@/lib/errors";
import { deleteMovement, getMovement } from "@/modules/money/money.service";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const movement = await getMovement(actor, id);
    if (!movement) throw new NotFoundError("Movimento non trovato");
    return jsonData(movement);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    await deleteMovement(actor, id);
    return jsonData({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
