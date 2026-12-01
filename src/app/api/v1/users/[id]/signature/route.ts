import { handleApiError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { readSignatureContent } from "@/modules/users/user.service";

type Params = { params: Promise<{ id: string }> };

/**
 * Serve la firma caricata da un utente (anteprima del profilo e del documento
 * preventivo). A differenza del logo della board NON è pubblica: la vede chi
 * ne gestisce il profilo o chi legge i preventivi (`canViewSignatureOf`).
 *
 * Header allineati alle altre immagini caricate — `nosniff`, CSP che nega
 * tutto, `X-Frame-Options: DENY` — e cache `private`: il contenuto di una
 * chiave non cambia mai (l'URL porta `?v=`), ma non deve finire nelle cache
 * condivise.
 */
export async function GET(_req: Request, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const { data, mimeType } = await readSignatureContent(actor, id);

    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": mimeType,
        "Content-Length": String(data.byteLength),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=3600",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Frame-Options": "DENY",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
