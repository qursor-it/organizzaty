import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getFixedCostsByCategoryMonthly } from "@/modules/fixed-costs/fixed-cost.service";

/**
 * GET /api/v1/fixed-costs/category-breakdown — stima mensile dei costi
 * attivi raggruppata per categoria (categoryId null = senza categoria).
 */
export async function GET() {
  try {
    const actor = await requireUser();
    const items = await getFixedCostsByCategoryMonthly(actor);
    return jsonData(items);
  } catch (error) {
    return handleApiError(error);
  }
}
