import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonList } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  createCategory,
  listCategories,
} from "@/modules/expenses/expense.service";

export async function GET() {
  try {
    const actor = await requireUser();
    const categories = await listCategories(actor);
    return jsonList(categories, {
      page: 1,
      pageSize: categories.length,
      total: categories.length,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireUser();
    const body = await req.json().catch(() => ({}));
    return jsonData(await createCategory(actor, body), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
