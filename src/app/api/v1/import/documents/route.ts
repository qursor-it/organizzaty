import { NextResponse, type NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  consumeImportRateLimit,
  importDocument,
} from "@/modules/doc-import/doc-import.service";

/**
 * Import idempotente di un documento (connettore Claude): 1 doc → 1 nota +
 * N task, `mode: "plan"` (default) restituisce il diff senza scrivere.
 * Contratto, policy di merge e rischi in docs/epic/connettore-claude-mcp.md;
 * permessi e validazione vivono nel service (canImportDocuments + zod), come
 * in tutte le altre route.
 *
 * `runtime nodejs`: la conversione markdown usa @tiptap/html/server (zeed-dom),
 * che gira solo in Node puro.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const actor = await requireUser();
    // Bucket condiviso col tool MCP `importa_documento` (consumeImportRateLimit):
    // il tetto è per attore, non per ingresso.
    const limit = await consumeImportRateLimit(actor.id);
    if (!limit.ok) {
      return NextResponse.json(
        {
          error: {
            code: "CONFLICT",
            message: "Troppi import ravvicinati: riprova tra qualche minuto.",
            details: {},
          },
        },
        {
          status: 429,
          headers: { "Retry-After": String(Math.ceil(limit.retryAfterMs / 1000)) },
        },
      );
    }
    const body = await req.json().catch(() => ({}));
    return jsonData(await importDocument(actor, body));
  } catch (error) {
    return handleApiError(error);
  }
}
