import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  getQuotesInvoicedTotal,
  getQuotesToInvoiceTotal,
  getQuotesTotal,
} from "@/modules/quotes/quote.service";

/**
 * GET /api/v1/quotes/totals — riepilogo usato in cima alla lista preventivi:
 * totale (esclusi stati negativi salvo filtro esplicito), da fatturare
 * (solo status=accepted) e fatturate (status=invoiced).
 */
export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const sp = req.nextUrl.searchParams;
    const status = sp.get("status") ?? undefined;
    const search = sp.get("search") ?? undefined;
    const [total, toInvoice, invoiced] = await Promise.all([
      getQuotesTotal(actor, { status, search }),
      getQuotesToInvoiceTotal(actor, { search }),
      getQuotesInvoicedTotal(actor, { search }),
    ]);
    return jsonData({ total, toInvoice, invoiced });
  } catch (error) {
    return handleApiError(error);
  }
}
