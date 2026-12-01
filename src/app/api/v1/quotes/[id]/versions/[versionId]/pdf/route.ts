import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonTooManyRequests } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import {
  consumeQuoteVersionRateLimit,
  getQuoteVersionPdfDownload,
  regenerateVersionPdf,
} from "@/modules/quotes/quote-version.service";
import { canManageQuotes } from "@/modules/quotes/quote.permissions";

type Params = { params: Promise<{ id: string; versionId: string }> };

/** Scarica il PDF di una versione specifica. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id, versionId } = await params;
    const { fileName, data } = await getQuoteVersionPdfDownload(
      actor,
      id,
      versionId,
    );
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": "application/pdf",
        // filename* con encoding RFC 5987: il nome porta il numero del
        // preventivo, che deriva dal prefisso configurato in impostazioni e
        // può contenere caratteri non-ASCII.
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        // Il browser deve fidarsi SOLO del Content-Type dichiarato: senza
        // nosniff il content-sniffing può reinterpretare i byte come HTML e
        // farli eseguire same-origin (stessa guardia della route di anteprima
        // allegati, src/app/api/v1/attachments/[id]/preview/route.ts).
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * Rifà il PDF di una versione che ne è rimasta priva. Su una versione che ce
 * l'ha già risponde 409: un documento consegnato non si riscrive.
 *
 * Stesso ordine della creazione (permesso → tetto → lavoro) e STESSO bucket:
 * rigenerare costa quanto generare, e un tetto per operazione si aggirerebbe
 * alternando le due rotte.
 */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id, versionId } = await params;
    requirePermission(canManageQuotes(actor), "Solo owner/admin");
    const limit = await consumeQuoteVersionRateLimit(actor.id, id);
    if (!limit.ok) {
      return jsonTooManyRequests(
        "Troppe rigenerazioni di PDF ravvicinate: riprova più tardi.",
        limit.retryAfterMs,
      );
    }
    return jsonData(await regenerateVersionPdf(actor, id, versionId), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
