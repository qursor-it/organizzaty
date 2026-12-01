import crypto from "node:crypto";

/**
 * Token di sblocco di una condivisione pubblica protetta da password, firmato
 * con HMAC-SHA256.
 *
 * Formato: `s1.base64url(payload).base64url(hmac)` — tre parti, dove `s1` è il
 * prefisso di versione ed entra nei dati firmati (si firma `s1.<payload>`).
 *
 * Perché è separato da session.ts: i due token viaggiano firmati con lo stesso
 * AUTH_SECRET (sessione utente, ticket collab), quindi la sola firma valida non
 * basta a distinguerli. Un token `{userId, exp}` non deve mai valere come
 * sblocco di una condivisione, né uno sblocco valere come sessione: il prefisso
 * `s1` (session.ts ha due sole parti, senza prefisso) e il campo `shareId`
 * obbligatorio garantiscono il rifiuto reciproco anche a secret identico.
 *
 * Funzioni pure e testabili — il secret è passato esplicito.
 */

export interface ShareAccessPayload {
  shareId: string;
  /** Epoch ms di FileShare.passwordUpdatedAt: cambio password ⇒ token morto. */
  pw: number;
  /** Scadenza in epoch millisecondi. */
  exp: number;
}

/** Durata di default dello sblocco: 2 ore. */
export const SHARE_ACCESS_TTL_MS = 1000 * 60 * 60 * 2;

/** Prefisso di versione del formato; fa parte dei dati firmati. */
const PREFIX = "s1";

function hmac(data: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(data).digest("base64url");
}

export function signShareAccess(
  payload: ShareAccessPayload,
  secret: string,
): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signed = `${PREFIX}.${data}`;
  return `${signed}.${hmac(signed, secret)}`;
}

export function verifyShareAccess(
  token: string,
  secret: string,
  now: number = Date.now(),
): ShareAccessPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [prefix, data, sig] = parts;
  if (prefix !== PREFIX) return null;

  const expected = hmac(`${prefix}.${data}`, secret);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(
      Buffer.from(data, "base64url").toString(),
    ) as ShareAccessPayload;
    if (
      typeof payload.shareId !== "string" ||
      typeof payload.pw !== "number" ||
      typeof payload.exp !== "number"
    ) {
      return null;
    }
    if (payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}
