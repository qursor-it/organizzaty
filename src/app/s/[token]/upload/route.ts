import { NextResponse, type NextRequest } from "next/server";
import { handleApiError, jsonData, jsonError } from "@/lib/api";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { withPublicTokenOrganization } from "@/lib/platform/public-tokens";
import { rateLimit } from "@/lib/rate-limit";
import { MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
import { addFileToSubmissionPublic } from "@/modules/file-shares/file-share.service";
import { readShareAccessFromRequest } from "../share-cookie";

/**
 * Caricamento di UN file dentro un invio aperto su un link pubblico. **NON
 * chiama `requireUser()`**: chi carica è un esterno senza account. Le
 * credenziali sono il token nell'URL e il cookie di sblocco firmato.
 *
 * Perché una route e non una server action: 10 file da 50MB non passano dal
 * `bodySizeLimit` delle server action. Il flusso è `createSubmissionAction` →
 * N POST qui (UN file per richiesta, mai un loop su un multipart gigante) →
 * `finalizeSubmissionAction`.
 *
 * Chi controlla cosa:
 *  - qui: firma e scadenza del cookie (`verifyShareAccess`), rate limit,
 *    dimensione dichiarata prima di leggere il corpo;
 *  - nel service: condivisione viva, tipo giusto, cookie di QUESTA share
 *    emesso con la password CORRENTE, appartenenza dell'invio alla share,
 *    tetto di file per invio, whitelist MIME e magic bytes del contenuto.
 *
 * La prova di sblocco passata al service è il payload del cookie così com'è:
 * l'unico dato di questa richiesta coperto da HMAC. Ricostruirla da `token` o
 * da un campo del form varrebbe come uno sblocco che nessuno ha mai fatto.
 */

// Max 40 file per link e per IP ogni ora: sono 4 invii pieni (il tetto per
// invio è 10), cioè molto più di quanto serva a un mittente in buona fede che
// riprova, e molto meno di quanto serva a usare il link come spazio di deposito.
const MAX_FILES_PER_WINDOW = 40;
const WINDOW_MS = 60 * 60 * 1000;

/**
 * Margine sopra il limite del singolo file per l'overhead del multipart
 * (boundary, header di parte, il campo `submissionId`). Serve a non rifiutare
 * per pochi byte un file che sta esattamente sul limite.
 */
const MULTIPART_OVERHEAD_BYTES = 1024 * 1024;

type Params = { params: Promise<{ token: string }> };

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

export async function POST(req: NextRequest, { params }: Params) {
  const { token } = await params;

  // GUARDIA PRECOCE, prima di qualunque altra cosa: l'unico controllo che si
  // può fare senza toccare il corpo. `request.formData()` bufferizza l'intero
  // upload prima di restituire il controllo, quindi un corpo dichiarato enorme
  // va rifiutato PRIMA — o basterebbero poche richieste per esaurire la memoria
  // del processo. Non rivela nulla: la risposta è la stessa per un token
  // inesistente, e chi dichiara meno di quanto manda viene comunque fermato
  // dal controllo su `file.size` e da quello del service.
  const declared = Number(req.headers.get("content-length"));
  if (
    Number.isFinite(declared) &&
    declared > MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES
  ) {
    return jsonError("VALIDATION_ERROR", "File troppo grande", 413);
  }

  const unlocked = readShareAccessFromRequest(req);
  if (!unlocked) {
    // Cookie assente, manomesso o scaduto: indistinguibile da "non hai mai
    // digitato la password", ed è esattamente il messaggio da dare.
    return jsonError("UNAUTHORIZED", "Link non sbloccato", 401);
  }

  const limit = await rateLimit(
    `share:upfile:${token}:${clientIp(req)}`,
    MAX_FILES_PER_WINDOW,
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
        const form = await req.formData();

        const parts = form.getAll("file");
        if (parts.length > 1) {
          // Il contratto è un file per richiesta: accettarne il primo e ignorare
          // gli altri farebbe sparire dei file senza dirlo a nessuno.
          throw new ValidationError("Un solo file per richiesta");
        }
        const file = parts[0];
        if (!(file instanceof File)) throw new ValidationError("File mancante");

        // Dimensione reale della parte, nota senza leggerne i byte: seconda difesa
        // dopo il Content-Length, prima di materializzare il file in memoria con
        // `arrayBuffer()`. Il service ricontrolla comunque (difesa in profondità).
        if (file.size > MAX_UPLOAD_BYTES) {
          return jsonError("VALIDATION_ERROR", "File troppo grande", 413);
        }

        const result = await addFileToSubmissionPublic(
          token,
          unlocked,
          String(form.get("submissionId") ?? ""),
          {
            fileName: file.name,
            mimeType: file.type,
            size: file.size,
            data: Buffer.from(await file.arrayBuffer()),
          },
        );
        // `attachmentId`, `fileName`, `fileSize`: quello che il service ritorna,
        // senza chiave di storage (non la espone nemmeno) e senza il resto della
        // riga.
        return jsonData(result, 201);
      },
      () => handleApiError(new NotFoundError("Condivisione non trovata")),
    );
  } catch (error) {
    // Tutto da `handleApiError`, che conserva lo status tipizzato: ValidationError
    // → 400 (tipo non consentito, magic bytes discordanti, tetto di file per
    // invio raggiunto), NotFoundError → 404 (token inesistente, tipo di share
    // sbagliato, invio di un'altra share: indistinguibili di proposito),
    // PermissionDeniedError → 403, InvalidStateTransitionError → 409, imprevisti
    // → 500 senza dettagli.
    //
    // Qui, a differenza del download, `InvalidStateTransitionError` NON diventa
    // 410: copre due casi diversi — link revocato/scaduto e invio già
    // completato — e "Gone" sul secondo sarebbe una bugia (l'invio esiste
    // eccome, è solo chiuso). 409 li descrive entrambi, e il messaggio del
    // service dice quale dei due è.
    return handleApiError(error);
  }
}
