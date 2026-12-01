import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getOverview } from "@/modules/dashboard/dashboard.service";

export async function GET() {
  try {
    const actor = await requireUser();
    return jsonData(await getOverview(actor));
  } catch (error) {
    return handleApiError(error);
  }
}
