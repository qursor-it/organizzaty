import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonTooManyRequests } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import {
  consumeQuoteVersionRateLimit,
  createQuoteVersion,
  listQuoteVersions,
} from "@/modules/quotes/quote-version.service";
import { canManageQuotes } from "@/modules/quotes/quote.permissions";

type Params = { params: Promise<{ id: string }> };

/** Versioni del documento, dalla più recente. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    return jsonData(await listQuoteVersions(actor, id));
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * Congela una nuova versione e ne genera il PDF. Nessun body: la versione
 * fotografa il preventivo così com'è sul database.
 *
 * Il permesso si controlla QUI, prima del rate limit, e non solo nel service
 * (che lo ricontrolla, come per la Server Action): chi non può generare
 * versioni non deve poter esaurire il bucket del preventivo a danno di chi
 * può. Il tetto scatta subito dopo, prima di snapshot, storage e stampa.
 */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    requirePermission(canManageQuotes(actor), "Solo owner/admin");
    const limit = await consumeQuoteVersionRateLimit(actor.id, id);
    if (!limit.ok) {
      return jsonTooManyRequests(
        "Troppe generazioni di documento ravvicinate: riprova più tardi.",
        limit.retryAfterMs,
      );
    }
    return jsonData(await createQuoteVersion(actor, id), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
