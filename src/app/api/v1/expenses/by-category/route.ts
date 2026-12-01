import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getExpensesByCategory } from "@/modules/expenses/expense.service";

/**
 * GET /api/v1/expenses/by-category — somma delle spese per categoria
 * (categoryId null = senza categoria), stessi filtri di GET /expenses.
 */
export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const sp = req.nextUrl.searchParams;
    const items = await getExpensesByCategory(actor, {
      status: sp.get("status") ?? undefined,
      categoryId: sp.get("categoryId") ?? undefined,
      projectId: sp.get("projectId") ?? undefined,
    });
    return jsonData(items);
  } catch (error) {
    return handleApiError(error);
  }
}
