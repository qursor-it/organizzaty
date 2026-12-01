import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getFixedCostsMonthlyTotal } from "@/modules/fixed-costs/fixed-cost.service";

export async function GET() {
  try {
    const actor = await requireUser();
    return jsonData({ monthlyTotal: await getFixedCostsMonthlyTotal(actor) });
  } catch (error) {
    return handleApiError(error);
  }
}
