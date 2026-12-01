import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonList } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  createCommunication,
  listCommunications,
  searchCommunications,
} from "@/modules/communications/communication.service";

/**
 * GET /api/v1/communications
 *  - ?q=...           ricerca full-text (opzionalmente ristretta a &clientId=; solo clienti, non lead)
 *  - ?clientId=...    elenco comunicazioni del cliente (ordine cronologico desc)
 *  - ?leadId=...      elenco outreach del lead (ordine cronologico desc)
 */
export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q");
    if (q) {
      const items = await searchCommunications(actor, {
        q,
        clientId: sp.get("clientId") ?? undefined,
        limit: sp.get("limit") ?? undefined,
      });
      return jsonList(items, {
        page: 1,
        pageSize: items.length,
        total: items.length,
      });
    }
    const items = await listCommunications(actor, {
      clientId: sp.get("clientId") ?? undefined,
      leadId: sp.get("leadId") ?? undefined,
    });
    return jsonList(items, {
      page: 1,
      pageSize: items.length,
      total: items.length,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/v1/communications — registra una comunicazione (manuale o via integrazione). */
export async function POST(req: NextRequest) {
  try {
    const actor = await requireUser();
    const body = await req.json().catch(() => ({}));
    return jsonData(await createCommunication(actor, body), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
