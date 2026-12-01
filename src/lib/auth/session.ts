import crypto from "node:crypto";

/**
 * Token di sessione stateless, firmato con HMAC-SHA256.
 *
 * Formato: `base64url(payload).base64url(hmac)`. Niente stato server: la
 * revoca avviene disattivando l'utente (getCurrentUser ricontrolla il DB ad
 * ogni richiesta). Funzioni pure e testabili — il secret è passato esplicito.
 */

export interface SessionPayload {
  userId: string;
  /** Scadenza in epoch millisecondi. */
  exp: number;
}

/** Durata di default della sessione: 7 giorni. */
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7;

function hmac(data: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(data).digest("base64url");
}

export function signSession(payload: SessionPayload, secret: string): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${data}.${hmac(data, secret)}`;
}

export function verifySession(
  token: string,
  secret: string,
  now: number = Date.now(),
): SessionPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [data, sig] = parts;

  const expected = hmac(data, secret);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(
      Buffer.from(data, "base64url").toString(),
    ) as SessionPayload;
    if (typeof payload.userId !== "string" || typeof payload.exp !== "number") {
      return null;
    }
    if (payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Ticket del collaborativo: stesso formato e stessa firma della sessione, in più
 * l'azienda in cui l'utente sta lavorando quando lo chiede. Il sidecar confronta
 * quell'azienda con la membership dell'utente e con l'azienda del documento
 * (services/collab/hooks.ts, onAuthenticate): un ticket senza azienda non si
 * accetta, così un documento di un'altra azienda non si apre nemmeno conoscendone l'id.
 */
export interface CollabTicketPayload extends SessionPayload {
  organizationId: string;
  /** Istante di emissione in millisecondi: il sidecar scarta i ticket nati prima di un cambio di password. */
  iat?: number;
}

export function signCollabTicket(payload: CollabTicketPayload, secret: string): string {
  return signSession(payload, secret);
}

export function verifyCollabTicket(
  token: string,
  secret: string,
  now: number = Date.now(),
): CollabTicketPayload | null {
  const payload = verifySession(token, secret, now) as (SessionPayload & { organizationId?: unknown }) | null;
  if (!payload || typeof payload.organizationId !== "string" || payload.organizationId === "") return null;
  const iat = (payload as { iat?: unknown }).iat;
  return {
    userId: payload.userId,
    organizationId: payload.organizationId,
    exp: payload.exp,
    ...(typeof iat === "number" ? { iat } : {}),
  };
}
