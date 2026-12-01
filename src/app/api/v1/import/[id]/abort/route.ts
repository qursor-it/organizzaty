import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { abortImport } from "@/modules/imports/import.service";

/** Annulla il caricamento in corso. */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser();
    const { id } = await ctx.params;
    return jsonData({ job: await abortImport(actor, id) });
  } catch (error) {
    return handleApiError(error);
  }
}
