import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getAccountStatement } from "@/modules/money/money.service";

type Params = { params: Promise<{ id: string }> };

/**
 * Estratto conto di un conto: anagrafica, totali, andamento mensile e pagina
 * di movimenti. Alimenta il modal aperto dalla pagina Conti & Movimenti, che
 * carica i dati lato client per non rifare tutte le query della pagina ad
 * ogni apertura.
 */
export async function GET(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const sp = req.nextUrl.searchParams;
    const statement = await getAccountStatement(actor, id, {
      page: sp.get("page") ?? undefined,
      pageSize: sp.get("pageSize") ?? undefined,
      search: sp.get("search") ?? undefined,
    });
    return jsonData(statement);
  } catch (error) {
    return handleApiError(error);
  }
}
