import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getInvoicesSummary } from "@/modules/invoices/invoice.service";

/**
 * GET /api/v1/invoices/summary — totale fatturato, incassato, da incassare
 * (esclude le fatture annullate salvo filtro esplicito su ?status=cancelled).
 */
export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const sp = req.nextUrl.searchParams;
    const summary = await getInvoicesSummary(actor, {
      status: sp.get("status") ?? undefined,
      search: sp.get("search") ?? undefined,
    });
    return jsonData(summary);
  } catch (error) {
    return handleApiError(error);
  }
}
