import type { NextRequest } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { isPreviewable } from "@/lib/mime-utils";
import {
  getAttachmentRecord,
  readAttachmentContent,
} from "@/modules/attachments/attachment.service";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;

    // Legge PRIMA il solo record: per i tipi non previewabili si redirige al
    // download senza toccare lo storage (niente lettura S3 inutile).
    const record = await getAttachmentRecord(actor, id);

    if (!isPreviewable(record.mimeType)) {
      // Location RELATIVO: in standalone `req.url` è l'indirizzo interno
      // (es. http://0.0.0.0:3000), non l'host pubblico dietro reverse proxy.
      return new Response(null, {
        status: 302,
        headers: { Location: `/api/v1/attachments/${id}/download` },
      });
    }

    const data = await readAttachmentContent(record);

    const contentType = record.mimeType.startsWith("text/")
      ? `${record.mimeType}; charset=utf-8`
      : record.mimeType;

    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": contentType,
        // Dai byte reali, non da `fileSize`: il record può divergere dal
        // contenuto effettivamente servito.
        "Content-Length": String(data.byteLength),
        // `filename*` + percent-encoding: gestisce correttamente i nomi
        // non-ASCII (la forma `filename=` li corrompe).
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(
          record.fileName,
        )}`,
        "X-Content-Type-Options": "nosniff",
        // Il contenuto di un allegato è immutabile (la storageKey non cambia
        // mai; la rinomina cambia solo il nome): la cache privata evita di
        // riscaricare l'intero file a ogni render delle thumb.
        "Cache-Control": "private, max-age=3600",
        // PDF: mostrato nel viewer nativo di Chromium dentro l'<iframe>
        // same-origin. La direttiva `sandbox` disabiliterebbe il viewer, quindi
        // per i PDF niente sandbox e framing consentito solo same-origin.
        ...(record.mimeType === "application/pdf"
          ? {
              "Content-Security-Policy": "default-src 'none'; frame-ancestors 'self'",
              "X-Frame-Options": "SAMEORIGIN",
            }
          : {
              // Immagini/testo: sono subresource/fetch, il sandbox non li
              // tocca; se aperti come documento restano isolati. L'SVG
              // (già sanificato) ammette i soli stili inline, per disegnarsi.
              "Content-Security-Policy":
                record.mimeType === "image/svg+xml"
                  ? "default-src 'none'; style-src 'unsafe-inline'; sandbox"
                  : "default-src 'none'; sandbox",
              "X-Frame-Options": "DENY",
            }),
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
