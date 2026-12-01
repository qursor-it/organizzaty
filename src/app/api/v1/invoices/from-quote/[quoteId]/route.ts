import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createInvoiceFromQuote } from "@/modules/invoices/invoice.service";

type Params = { params: Promise<{ quoteId: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { quoteId } = await params;
    return jsonData(await createInvoiceFromQuote(actor, quoteId), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
