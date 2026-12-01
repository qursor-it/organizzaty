/**
 * Verifica del cookie di supporto nel middleware (runtime edge, solo Web Crypto): firma HMAC e
 * scadenza, senza database. Dice se il cookie e' ancora "vivo": uno morto non blocca niente e si
 * cancella. Il consenso (revoca) e l'amministratore li vede solo il server (support.session.ts).
 * Stesso formato e stesso confronto di support.cookie.ts: si ricalcola la firma attesa, si
 * codifica in base64url e si confrontano le stringhe, cosi' edge e server dicono sempre lo stesso.
 */

const keys = new Map<string, Promise<CryptoKey>>();

function keyFor(secret: string): Promise<CryptoKey> {
  let key = keys.get(secret);
  if (!key) {
    key = crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    keys.set(secret, key);
  }
  return key;
}

function toBase64url(bytes: ArrayBuffer): string {
  let binary = "";
  for (const b of new Uint8Array(bytes)) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(text: string): string | null {
  try {
    const padded = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
    const binary = atob(padded);
    return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

export async function isSupportCookieLive(raw: string, secret: string | undefined, now = Date.now()): Promise<boolean> {
  if (!secret) return false;
  const parts = raw.split(".");
  if (parts.length !== 2) return false;
  const [data, signature] = parts;
  const expected = toBase64url(await crypto.subtle.sign("HMAC", await keyFor(secret), new TextEncoder().encode(data)));
  if (signature.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= signature.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return false;
  const body = fromBase64url(data);
  if (!body) return false;
  try {
    const p = JSON.parse(body) as { typ?: unknown; exp?: unknown };
    return p.typ === "support-session" && typeof p.exp === "number" && p.exp > now;
  } catch {
    return false;
  }
}
