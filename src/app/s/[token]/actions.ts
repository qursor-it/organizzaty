"use server";

import { cookies, headers } from "next/headers";
import { signShareAccess } from "@/lib/auth/share-access";
import { messageFromError, NotFoundError } from "@/lib/errors";
import { withPublicTokenOrganization } from "@/lib/platform/public-tokens";
import { rateLimit } from "@/lib/rate-limit";
import {
  createSubmissionPublic,
  finalizeSubmissionPublic,
  unlockShare,
} from "@/modules/file-shares/file-share.service";
import {
  clampShareAccessExp,
  readShareAccess,
  shareAccessMaxAge,
  shareAccessSecret,
  shareCookiePath,
  shareCookieSecure,
  SHARE_ACCESS_COOKIE,
} from "./share-cookie";

/**
 * Azioni del link pubblico delle condivisioni. Come quelle di `/call/<token>`
 * RITORNANO l'errore invece di propagarlo: dall'altra parte c'è un esterno
 * senza account, e una schermata d'errore di Next al posto della pagina è il
 * peggior biglietto da visita possibile — per giunta in casi normalissimi (il
 * link è stato revocato mentre la pagina era aperta).
 */

export interface ShareUnlockState {
  error?: string;
  success?: boolean;
}

// Anti brute-force sulla password del link: max 20 tentativi per IP ogni 15
// minuti. X-Forwarded-For è impostato dal client e quindi spoofabile (il
// valore più a sinistra non è affidabile): chi ruota l'header ottiene un
// bucket nuovo a ogni richiesta, quindi il limite per IP da solo non basta.
const MAX_PER_IP = 20;
// ...e max 30 tentativi per token: non dipende da nessun header ed è la vera
// protezione del singolo link, che è esattamente il bersaglio di chi prova
// password a raffica.
const MAX_PER_TOKEN = 30;
const WINDOW_MS = 15 * 60 * 1000;

/** Un solo messaggio: non dice se a fermare il tentativo è l'IP o il token. */
const TOO_MANY = "Troppi tentativi. Riprova più tardi.";

/**
 * Cookie assente, scaduto o manomesso in una delle action dell'invio. Non è un
 * errore da schermata rossa: è quello che succede a chi lascia la pagina aperta
 * più del TTL dello sblocco, e la cura è ridigitare la password.
 */
const NON_SBLOCCATO =
  "Link non sbloccato o sessione scaduta. Ricarica la pagina e inserisci di nuovo la password.";

/**
 * Traccia server-side di un fallimento del flusso pubblico. Quello che torna
 * all'esterno è volutamente generico (e per lo sblocco è lo stesso messaggio
 * per ogni causa): senza questa riga un guasto in produzione — storage giù,
 * token firmato male, eccezione imprevista nel service — non lascerebbe NULLA
 * nei log, e l'unico sintomo sarebbe un utente che dice "non funziona".
 *
 * Solo `console.error`, come il resto del modulo: non cambia mai il valore di
 * ritorno dell'action, e i dati sensibili (password, byte dei file) non
 * passano da qui — l'errore porta con sé al massimo token e id.
 */
function logPublic(azione: string, error: unknown): void {
  console.error(`[share-public] ${azione} fallita:`, error);
}

async function clientIp(): Promise<string> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return h.get("x-real-ip") ?? "unknown";
}

/**
 * Sblocco con password. Al successo emette il cookie firmato — l'unica prova
 * di sblocco che la pagina e la route di download accetteranno — e ritorna
 * `success`, così il client fa `router.refresh()` e la pagina si ridisegna
 * sbloccata.
 *
 * Il messaggio d'errore arriva dal service e vale per tutti i modi in cui uno
 * sblocco può fallire (password errata, token inventato, link morto): qui non
 * si aggiunge nessun dettaglio, o diventerebbe un oracolo per scoprire quali
 * link esistono. Il motivo vero finisce nei log del server (vedi `logPublic`).
 */
export async function unlockShareAction(
  _prev: ShareUnlockState,
  formData: FormData,
): Promise<ShareUnlockState> {
  const token = String(formData.get("token") ?? "");

  // Entrambi i contatori vengono incrementati SEMPRE (come nel login): se si
  // uscisse al primo fallimento, il secondo bucket non conterebbe i tentativi.
  const ipLimit = await rateLimit(`share:pw:${await clientIp()}`, MAX_PER_IP, WINDOW_MS);
  const tokenLimit = await rateLimit(
    `share:pw:token:${token}`,
    MAX_PER_TOKEN,
    WINDOW_MS,
  );
  if (!ipLimit.ok || !tokenLimit.ok) return { error: TOO_MANY };

  // L'azienda è quella della riga del token; un token sconosciuto dà lo stesso
  // messaggio di una password errata (nessun oracolo sui link che esistono).
  return withPublicTokenOrganization(
    "fileShare",
    token,
    async (): Promise<ShareUnlockState> => {
      try {
        const { shareId, passwordUpdatedAt, expiresAt } = await unlockShare(token, {
          password: formData.get("password"),
        });

        const now = Date.now();
        const exp = clampShareAccessExp(now, expiresAt);
        const value = signShareAccess(
          { shareId, pw: passwordUpdatedAt.getTime(), exp },
          shareAccessSecret(),
        );

        (await cookies()).set(SHARE_ACCESS_COOKIE, value, {
          // Solo il link che l'ha emesso: né le altre condivisioni né il resto
          // dell'app devono vedere questo cookie passare.
          path: shareCookiePath(token),
          httpOnly: true,
          sameSite: "lax",
          secure: shareCookieSecure(),
          maxAge: shareAccessMaxAge(now, exp),
        });

        return { success: true };
      } catch (error) {
        logPublic("sblocco del link", error);
        return { error: messageFromError(error) };
      }
    },
    () => {
      logPublic("sblocco del link", new Error("token sconosciuto"));
      return { error: "Password non corretta" };
    },
  );
}

// --- Invio file (condivisioni di tipo "upload") ---

/**
 * Un invio aperto è una riga bozza in DB: 5 per link e per IP ogni ora bastano
 * a chi carica in buona fede (e riprova un paio di volte), ma impediscono a chi
 * ha la password di riempire l'inbox di bozze. Il tetto sui singoli FILE sta
 * sulla route di upload, che è l'altra metà del flusso.
 */
const MAX_SUBMISSIONS = 5;
const SUBMISSION_WINDOW_MS = 60 * 60 * 1000;

export interface ShareSubmissionState {
  error?: string;
  /** Id dell'invio aperto: il client lo rimanda a ogni file e alla chiusura. */
  submissionId?: string;
}

export interface ShareFinalizeState {
  error?: string;
  success?: string;
  fileCount?: number;
}

/**
 * Apre l'invio PRIMA di caricare i file: 10 file da 50MB non passano dal
 * `bodySizeLimit` delle server action, quindi i byte viaggiano su una route
 * dedicata (un file per richiesta) e questa action si limita a creare la bozza
 * che li accoglierà.
 *
 * La prova di sblocco è il payload del cookie firmato, passato al service COSÌ
 * COM'È: il token nell'URL e i campi del form arrivano da chi apre il link e
 * non provano nulla. La ri-validazione (cookie di QUESTA share? password ancora
 * quella?) vive nel service, che la rifà a ogni chiamata contro la riga in DB.
 */
export async function createSubmissionAction(
  _prev: ShareSubmissionState,
  formData: FormData,
): Promise<ShareSubmissionState> {
  const token = String(formData.get("token") ?? "");

  const unlocked = await readShareAccess();
  if (!unlocked) return { error: NON_SBLOCCATO };

  const limit = await rateLimit(
    `share:sub:${token}:${await clientIp()}`,
    MAX_SUBMISSIONS,
    SUBMISSION_WINDOW_MS,
  );
  if (!limit.ok) return { error: TOO_MANY };

  return withPublicTokenOrganization(
    "fileShare",
    token,
    async (): Promise<ShareSubmissionState> => {
      try {
        const { submissionId } = await createSubmissionPublic(token, unlocked, {
          uploaderName: String(formData.get("uploaderName") ?? ""),
          // Campo facoltativo: `null` (campo assente) non è una stringa e farebbe
          // fallire lo schema, mentre "" è già trattato come "non compilato".
          message: formData.get("message") ?? undefined,
        });
        return { submissionId };
      } catch (error) {
        logPublic("apertura dell'invio", error);
        return { error: messageFromError(error) };
      }
    },
    () => ({ error: messageFromError(new NotFoundError("Condivisione non trovata")) }),
  );
}

/**
 * Chiude l'invio: da qui in poi è una riga dell'inbox interna e non accetta
 * altri file. È l'unico punto che fa scattare la notifica, quindi va chiamato
 * una volta sola e solo se almeno un file è arrivato davvero (il service
 * rifiuta comunque un invio a zero file: sarebbe una riga vuota e una notifica
 * per niente).
 *
 * Nessun rate limit proprio: per arrivare qui serve un `submissionId` creato
 * dall'action qui sopra, che il suo tetto ce l'ha, e un invio si chiude una
 * volta sola (il secondo tentativo trova la bozza già completata).
 */
export async function finalizeSubmissionAction(
  _prev: ShareFinalizeState,
  formData: FormData,
): Promise<ShareFinalizeState> {
  const token = String(formData.get("token") ?? "");
  const submissionId = String(formData.get("submissionId") ?? "");

  const unlocked = await readShareAccess();
  if (!unlocked) return { error: NON_SBLOCCATO };

  return withPublicTokenOrganization(
    "fileShare",
    token,
    async (): Promise<ShareFinalizeState> => {
      try {
        const { fileCount } = await finalizeSubmissionPublic(
          token,
          unlocked,
          submissionId,
        );
        return { success: "File inviati, grazie!", fileCount };
      } catch (error) {
        logPublic("chiusura dell'invio", error);
        return { error: messageFromError(error) };
      }
    },
    () => ({ error: messageFromError(new NotFoundError("Condivisione non trovata")) }),
  );
}
