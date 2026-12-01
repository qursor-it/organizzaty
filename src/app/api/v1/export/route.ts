import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { requireSessionActor } from "@/modules/exports/export.permissions";
import { getLatestExport, requestOrganizationExport } from "@/modules/exports/export.service";

/** Stato dell'ultima esportazione dell'azienda. Solo owner, solo sessione. */
export async function GET() {
  try {
    const actor = await requireUser({ allowLocked: true, allowDeleting: true });
    requireSessionActor(actor);
    return jsonData({ job: await getLatestExport(actor) });
  } catch (error) {
    return handleApiError(error);
  }
}

/** Avvia l'esportazione (o ritorna quella gia' attiva). Il lavoro continua in background. */
export async function POST() {
  try {
    const actor = await requireUser({ allowLocked: true, allowDeleting: true });
    requireSessionActor(actor);
    const job = await requestOrganizationExport(actor);
    return jsonData({ id: job.id, status: job.status }, 202);
  } catch (error) {
    return handleApiError(error);
  }
}
