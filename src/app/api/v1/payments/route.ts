import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonList } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createPayment, listPayments } from "@/modules/payments/payment.service";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const sp = req.nextUrl.searchParams;
    const result = await listPayments(actor, {
      page: sp.get("page") ?? undefined,
      pageSize: sp.get("pageSize") ?? undefined,
      status: sp.get("status") ?? undefined,
      clientId: sp.get("clientId") ?? undefined,
      invoiceId: sp.get("invoiceId") ?? undefined,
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
    return jsonData(await createPayment(actor, body), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
