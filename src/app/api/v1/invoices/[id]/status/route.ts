import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { changeInvoiceStatus } from "@/modules/invoices/invoice.service";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    return jsonData(await changeInvoiceStatus(actor, id, body));
  } catch (error) {
    return handleApiError(error);
  }
}
