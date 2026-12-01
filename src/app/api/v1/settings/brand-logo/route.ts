import type { NextRequest } from "next/server";
import { handleApiError } from "@/lib/api";
import { withOrganization } from "@/lib/organization-context";
import { anonymousBrandOrganizationId } from "@/lib/platform/public-brand";
import { NotFoundError } from "@/lib/errors";
import { readBrandLogoContent } from "@/modules/settings/settings.service";

/**
 * Serve il logo della board caricato dalla pagina Impostazioni.
 *
 * **Pubblica di proposito, senza `requireUser`**: è l'indirizzo che finisce in
 * `AppSettings.brandLogoUrl`, e quel campo lo leggono anche le pagine che un
 * destinatario esterno apre senza account — la proposta di call
 * (`/call/[token]`) e la condivisione file (`/s/[token]`), entrambe già
 * costruite su `getPublicBrand`. Un logo è per definizione contenuto destinato
 * a essere visto da fuori; chiederlo dietro sessione significherebbe mostrare
 * quelle pagine senza marchio proprio a chi deve vederlo.
 *
 * L'azienda del logo è nell'indirizzo (`?org=`): non c'è un utente da cui
 * ricavarla. Gli indirizzi vecchi, salvati prima della multi-azienda, non
 * l'hanno: valgono solo se nel database c'è una sola azienda. L'id è un cuid,
 * non si enumera, e il logo è comunque pubblico.
 *
 * Header allineati all'anteprima degli allegati — `nosniff`, CSP che nega
 * tutto, `X-Frame-Options: DENY` — perché anche qui si serve un file caricato
 * da qualcuno. La cache è invece `public`: il contenuto di una chiave non
 * cambia mai (sostituire il logo scrive una chiave nuova, e l'URL porta il
 * `?v=` corrispondente), quindi può stare anche nelle cache intermedie.
 */
export async function GET(req: NextRequest) {
  try {
    const organizationId =
      req.nextUrl.searchParams.get("org") || (await anonymousBrandOrganizationId());
    if (!organizationId) throw new NotFoundError("Logo non trovato");
    const { data, mimeType } = await withOrganization(organizationId, () => readBrandLogoContent());

    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": mimeType,
        "Content-Length": String(data.byteLength),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=3600",
        // L'SVG (già sanificato al caricamento) ammette i soli stili inline.
        "Content-Security-Policy":
          mimeType === "image/svg+xml"
            ? "default-src 'none'; style-src 'unsafe-inline'; sandbox"
            : "default-src 'none'; sandbox",
        "X-Frame-Options": "DENY",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
