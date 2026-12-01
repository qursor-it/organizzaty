import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { duplicateInvoice } from "@/modules/invoices/invoice.service";

type Params = { params: Promise<{ id: string }> };

/** Crea una copia indipendente della fattura, in bozza (v. duplicateInvoice). Nessun body. */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    return jsonData(await duplicateInvoice(actor, id), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
