import type { NextRequest } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getAttachmentForDownload } from "@/modules/attachments/attachment.service";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const { record, data } = await getAttachmentForDownload(actor, id);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": record.mimeType,
        // Dai byte reali, non da `fileSize`: il record può divergere dal
        // contenuto effettivamente servito.
        "Content-Length": String(data.byteLength),
        // mimeType è caricato dall'utente: forziamo download + no sniffing e
        // isoliamo il contenuto (niente esecuzione nel contesto del sito).
        //
        // L'apostrofo si percent-encoda a mano: `encodeURIComponent` lo lascia
        // passare, ma in `filename*` (RFC 5987) è un carattere di sintassi —
        // separa charset, lingua e nome — e un "L'offerta.pdf" troncherebbe il
        // nome del file per chi lo scarica.
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(
          record.fileName,
        ).replace(/'/g, "%27")}`,
        "X-Content-Type-Options": "nosniff",
        // La regola globale non copre più queste route (vedi next.config.ts):
        // il framing va negato esplicitamente.
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
