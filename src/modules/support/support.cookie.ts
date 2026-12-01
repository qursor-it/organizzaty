import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Il cookie della sessione di supporto: `base64url(payload).base64url(hmac)`, HMAC-SHA256 con
 * `AUTH_SECRET`, come la sessione (src/lib/auth/session.ts) ma con un tipo nel payload, cosi' un
 * altro token firmato con lo stesso segreto non vale mai qui. Funzioni pure.
 */
export interface SupportCookiePayload {
  /** L'amministratore della piattaforma: il cookie non vale per nessun altro. */
  adminId: string;
  organizationId: string;
  grantId: string;
  /** Identifica questa sessione: l'uscita automatica si scrive una volta sola per sessione. */
  sid: string;
  /** Scadenza in epoch millisecondi: il minimo tra la fine del consenso e le 8 ore. */
  exp: number;
}

const TYPE = "support-session";

function hmac(data: string, secret: string): string {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

export function signSupportCookie(payload: SupportCookiePayload, secret: string): string {
  const data = Buffer.from(JSON.stringify({ typ: TYPE, ...payload })).toString("base64url");
  return `${data}.${hmac(data, secret)}`;
}

/** Il payload se la firma torna (anche scaduto: lo giudica il chiamante), altrimenti null. */
export function verifySupportCookie(token: string, secret: string): SupportCookiePayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const a = Buffer.from(sig);
  const b = Buffer.from(hmac(data, secret));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(data, "base64url").toString()) as Record<string, unknown>;
    if (p.typ !== TYPE) return null;
    if (![p.adminId, p.organizationId, p.grantId, p.sid].every((v) => typeof v === "string" && v !== "")) return null;
    if (typeof p.exp !== "number" || !Number.isFinite(p.exp)) return null;
    return { adminId: p.adminId as string, organizationId: p.organizationId as string, grantId: p.grantId as string, sid: p.sid as string, exp: p.exp };
  } catch {
    return null;
  }
}
