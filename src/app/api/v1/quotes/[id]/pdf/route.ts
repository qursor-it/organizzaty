import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { NotFoundError } from "@/lib/errors";
import {
  generateQuotePdfDocument,
  getQuote,
  getQuotePdfDownload,
} from "@/modules/quotes/quote.service";

type Params = { params: Promise<{ id: string }> };

/** Genera un nuovo PDF per il preventivo. */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    return jsonData(await generateQuotePdfDocument(actor, id), 201);
  } catch (error) {
    return handleApiError(error);
  }
}

/** Scarica l'ultimo PDF generato. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const quote = await getQuote(actor, id);
    const latest = quote.pdfs[0];
    if (!latest) throw new NotFoundError("Nessun PDF generato");
    const { fileName, data } = await getQuotePdfDownload(actor, latest.id);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": "application/pdf",
        // filename* con encoding RFC 5987: il nome deriva dal prefisso
        // preventivi nelle impostazioni (owner/admin) e potrebbe contenere
        // virgolette/caratteri non-ASCII che romperebbero l'header interpolato.
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        // Come sulla route di versione: il Content-Type dichiarato è l'unica
        // interpretazione ammessa, niente content-sniffing.
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
