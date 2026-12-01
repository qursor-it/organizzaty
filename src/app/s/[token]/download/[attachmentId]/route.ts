import { NextResponse, type NextRequest } from "next/server";
import { handleApiError, jsonError } from "@/lib/api";
import { InvalidStateTransitionError, NotFoundError } from "@/lib/errors";
import { withPublicTokenOrganization } from "@/lib/platform/public-tokens";
import { rateLimit } from "@/lib/rate-limit";
import { getShareFileForDownloadPublic } from "@/modules/file-shares/file-share.service";
import { readShareAccessFromRequest } from "../../share-cookie";

/**
 * Download di un file da un link pubblico. **NON chiama `requireUser()`**: chi
 * apre il link è un esterno senza account. Le credenziali sono il token
 * nell'URL e il cookie di sblocco firmato, e nient'altro.
 *
 * Chi controlla cosa:
 *  - qui: firma e scadenza del cookie (`verifyShareAccess`), rate limit,
 *    header induriti della risposta;
 *  - nel service: condivisione viva, tipo giusto, cookie di QUESTA share
 *    emesso con la password CORRENTE, appartenenza dell'allegato alla share.
 *
 * La prova di sblocco passata al service è il payload del cookie così com'è:
 * l'unico dato di questa richiesta coperto da HMAC. Ricostruirla da `token` o
 * da un parametro varrebbe come uno sblocco che nessuno ha mai fatto.
 */

// Max 120 download per link e per IP ogni 10 minuti: un link sbloccato non
// deve diventare una CDN. Il bucket include il token perché il limite protegge
// la singola condivisione (l'IP da solo è spoofabile via X-Forwarded-For).
const MAX_DOWNLOADS = 120;
const WINDOW_MS = 10 * 60 * 1000;

type Params = { params: Promise<{ token: string; attachmentId: string }> };

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

export async function GET(req: NextRequest, { params }: Params) {
  const { token, attachmentId } = await params;

  const unlocked = readShareAccessFromRequest(req);
  if (!unlocked) {
    // Cookie assente, manomesso o scaduto: è indistinguibile da "non hai mai
    // digitato la password", ed è esattamente il messaggio da dare.
    return jsonError("UNAUTHORIZED", "Link non sbloccato", 401);
  }

  const limit = await rateLimit(
    `share:dl:${token}:${clientIp(req)}`,
    MAX_DOWNLOADS,
    WINDOW_MS,
  );
  if (!limit.ok) {
    return NextResponse.json(
      {
        error: {
          code: "TOO_MANY_REQUESTS",
          message: "Troppe richieste. Riprova più tardi.",
          details: {},
        },
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(limit.retryAfterMs / 1000)) },
      },
    );
  }

  try {
    // L'azienda è quella della riga del token; un token sconosciuto è lo stesso
    // 404 che dava il service.
    return await withPublicTokenOrganization(
      "fileShare",
      token,
      async () => {
        const { file, data } = await getShareFileForDownloadPublic(
          token,
          unlocked,
          attachmentId,
        );
        return new Response(new Uint8Array(data), {
          headers: {
            "Content-Type": file.mimeType,
            // Dai byte reali, non da `fileSize`: il record può divergere dal
            // contenuto effettivamente servito.
            "Content-Length": String(data.byteLength),
            // mimeType e nome arrivano da un file caricato da un umano: forziamo
            // download + no sniffing e isoliamo il contenuto (niente esecuzione
            // nel contesto del sito).
            //
            // L'apostrofo si percent-encoda a mano: `encodeURIComponent` lo lascia
            // passare, ma in `filename*` (RFC 5987) è un carattere di sintassi —
            // separa charset, lingua e nome — e un "L'offerta.pdf" troncherebbe il
            // nome del file per chi lo scarica.
            "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(
              file.fileName,
            ).replace(/'/g, "%27")}`,
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            // Perché questa CSP arriva davvero al client: `next.config.ts` esclude
            // `/s/:token/download/:path*` dalla regola globale degli header (come
            // già faceva per gli allegati) e le serve `fileResponseSecurityHeaders`,
            // che di proposito NON contiene CSP né X-Frame-Options.
            //
            // L'esclusione non è cosmetica ed è VERIFICATA sul server: per un
            // header che entrambe le regole definiscono vince `next.config`, che
            // SOSTITUISCE il valore scritto qui — non si sommano, e il browser non
            // interseca due policy. Senza quella riga in next.config, in risposta
            // uscirebbe la CSP globale (`default-src 'self'; …`) e questa — molto
            // più stretta, giusta per dei byte caricati da umani e serviti a
            // esterni — non si vedrebbe mai. Se si tocca next.config, si ricontrolla
            // questa risposta.
            "Content-Security-Policy": "default-src 'none'; sandbox",
            // Link pubblico: i byte non devono restare in cache condivise o nel
            // disco del browser dopo che il link è stato revocato.
            "Cache-Control": "private, no-store",
          },
        });
      },
      () => handleApiError(new NotFoundError("Condivisione non trovata")),
    );
  } catch (error) {
    // Mappa degli errori del service (tabella del task 8), con UNA scelta
    // deliberata: `InvalidStateTransitionError` — link revocato o scaduto DOPO
    // lo sblocco — esce come **410 Gone** invece del 409 di default. 409
    // suggerirebbe un conflitto risolvibile ritentando, mentre qui la risorsa
    // non tornerà: 410 è ciò che un client di download deve sentirsi dire, e
    // il messaggio ("Link disattivato" / "Link scaduto") resta quello generico
    // del service. Non è un oracolo: per arrivare fin qui bisogna già avere un
    // cookie firmato per questa condivisione.
    // Il resto passa da `handleApiError` e conserva lo status tipizzato:
    // NotFoundError → 404 (token inesistente, tipo sbagliato, allegato di
    // un'altra share: indistinguibili di proposito), PermissionDeniedError →
    // 403 (cookie di un'altra share o di una password superata), imprevisti →
    // 500 senza dettagli.
    if (error instanceof InvalidStateTransitionError) {
      return jsonError("INVALID_STATE_TRANSITION", error.message, 410);
    }
    return handleApiError(error);
  }
}
