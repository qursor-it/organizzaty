import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getRecurringIncomesMonthlyTotal } from "@/modules/recurring-incomes/recurring-income.service";

export async function GET() {
  try {
    const actor = await requireUser();
    return jsonData({ monthlyTotal: await getRecurringIncomesMonthlyTotal(actor) });
  } catch (error) {
    return handleApiError(error);
  }
}
