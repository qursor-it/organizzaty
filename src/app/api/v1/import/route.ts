import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getLatestImport, startImportUpload } from "@/modules/imports/import.service";

/** L'ultima importazione dell'azienda. Solo owner, solo sessione. */
export async function GET() {
  try {
    const actor = await requireUser();
    return jsonData({ job: await getLatestImport(actor) });
  } catch (error) {
    return handleApiError(error);
  }
}

/** Apre il caricamento dell'archivio: { size, fileName }. */
export async function POST(req: NextRequest) {
  try {
    const actor = await requireUser();
    const body = (await req.json().catch(() => ({}))) as { size?: number; fileName?: string };
    const started = await startImportUpload(actor, { size: body.size as number, fileName: body.fileName as string });
    return jsonData(started, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
