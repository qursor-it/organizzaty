import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getStorageUsage } from "@/modules/attachments/attachment.service";

/**
 * Spazio occupato dai file (allegati + PDF preventivi), con la quota soft
 * configurata. 401 senza sessione, 403 senza `attachments:read`.
 */
export async function GET() {
  try {
    const actor = await requireUser();
    return jsonData(await getStorageUsage(actor));
  } catch (error) {
    return handleApiError(error);
  }
}
