import type { NextRequest } from "next/server";
import { z } from "zod";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { searchAll } from "@/modules/search/search.service";

// Limite risultati per facet: clampato 1-50 per evitare che un client passi
// un valore enorme (es. limit=100000000) che finirebbe come `take` Prisma /
// `LIMIT` SQL in 6 query, esaurendo le risorse del DB. `.catch(5)` copre sia
// valori non numerici sia fuori range, ricadendo sul default.
const limitSchema = z.coerce.number().int().min(1).max(50).catch(5);

export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q") ?? "";
    const limit = limitSchema.parse(sp.get("limit") ?? 5);
    const results = await searchAll(actor, q, limit);
    return jsonData(results);
  } catch (error) {
    return handleApiError(error);
  }
}
