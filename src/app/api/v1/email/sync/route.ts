import { type NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { canSyncAllEmail } from "@/modules/email-accounts/email-account.permissions";
import { syncAllAccounts } from "@/modules/email-accounts/email-account.service";

/**
 * Endpoint per la sync globale delle caselle dell'azienda di chi chiama
 * (tutti gli account email attivi di quell'azienda).
 * Pensato per essere chiamato da un cron esterno (Jenkins/crontab)
 * con un token API: POST /api/v1/email/sync -H "Authorization: Bearer hub_..."
 */
export async function POST(_req: NextRequest) {
  try {
    const user = await requireUser();
    requirePermission(canSyncAllEmail(user), "Solo l'owner può lanciare la sync globale");
    const results = await syncAllAccounts();
    return jsonData(results);
  } catch (error) {
    return handleApiError(error);
  }
}
