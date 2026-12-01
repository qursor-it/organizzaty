import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getForecast } from "@/modules/forecast/forecast.service";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const sp = req.nextUrl.searchParams;
    const result = await getForecast(actor, {
      months: sp.get("months") ?? undefined,
      includeInvoices: sp.get("includeInvoices") ?? undefined,
      includeExpectedPayments: sp.get("includeExpectedPayments") ?? undefined,
      includeOpenQuotes: sp.get("includeOpenQuotes") ?? undefined,
      includeFixedCosts: sp.get("includeFixedCosts") ?? undefined,
      excludeTaxAccounts: sp.get("excludeTaxAccounts") ?? undefined,
    });
    return jsonData(result);
  } catch (error) {
    return handleApiError(error);
  }
}
