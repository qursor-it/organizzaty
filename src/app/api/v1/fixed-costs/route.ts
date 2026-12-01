import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonList } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  createFixedCost,
  listFixedCosts,
} from "@/modules/fixed-costs/fixed-cost.service";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const sp = req.nextUrl.searchParams;
    const result = await listFixedCosts(actor, {
      page: sp.get("page") ?? undefined,
      pageSize: sp.get("pageSize") ?? undefined,
      categoryId: sp.get("categoryId") ?? undefined,
      frequency: sp.get("frequency") ?? undefined,
      activeOnly: sp.get("activeOnly") ?? undefined,
    });
    return jsonList(result.items, {
      page: result.page,
      pageSize: result.pageSize,
      total: result.total,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireUser();
    const body = await req.json().catch(() => ({}));
    return jsonData(await createFixedCost(actor, body), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
