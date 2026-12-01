import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import QRCode from "qrcode";

/**
 * TOTP (RFC 6238, SHA-1, 6 cifre, passo 30 s) su node:crypto, senza librerie
 * di terzi per l'algoritmo. Il segreto si cifra con una chiave derivata
 * (HKDF) da EMAIL_ENCRYPTION_KEY, con etichetta propria, nello stesso formato
 * `iv.ciphertext.tag` di encrypt.ts.
 */

const STEP_SECONDS = 30;
const DIGITS = 6;
const SECRET_BYTES = 20;
const WINDOW = 1;
const DEFAULT_ISSUER = "Organizzaty";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
// Alfabeto dei codici di recupero (Crockford): niente I, L, O, U.
const RECOVERY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const RECOVERY_RE = /^[0-9A-HJKMNP-TV-Z]{10}$/;

function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(input: string): Buffer | null {
  const clean = input.replace(/=+$/, "").toUpperCase();
  if (!/^[A-Z2-7]+$/.test(clean)) return null;
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    value = ((value << 5) | B32.indexOf(ch)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateSecret(): string {
  return base32Encode(randomBytes(SECRET_BYTES));
}

/** URI otpauth: escape di ogni componente, nessun parametro in piu'. */
export function buildOtpAuthUri(opts: { secret: string; email: string; issuer?: string }): string {
  const issuer = opts.issuer ?? DEFAULT_ISSUER;
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(opts.email)}`;
  const params = [
    `secret=${encodeURIComponent(opts.secret)}`,
    `issuer=${encodeURIComponent(issuer)}`,
    "algorithm=SHA1",
    `digits=${DIGITS}`,
    `period=${STEP_SECONDS}`,
  ].join("&");
  return `otpauth://totp/${label}?${params}`;
}

function hotp(key: Buffer, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", key).update(msg).digest();
  const off = h[h.length - 1] & 0x0f;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** DIGITS).padStart(DIGITS, "0");
}

/**
 * Verifica un codice a 6 cifre. `now` e' in millisecondi. Accetta il passo
 * corrente e i vicini (+-1); rifiuta ogni passo <= `lastUsedStep` (nessun
 * riuso). Non lancia mai su input malformato.
 */
export function verifyCode(
  secret: string,
  code: string,
  lastUsedStep: number,
  now: number = Date.now(),
): { ok: true; step: number } | { ok: false } {
  if (typeof code !== "string" || !/^[0-9]{6}$/.test(code)) return { ok: false };
  const key = base32Decode(secret);
  if (!key || key.length === 0) return { ok: false };
  const current = Math.floor(now / 1000 / STEP_SECONDS);
  const given = Buffer.from(code);
  let found = -1;
  for (let step = current - WINDOW; step <= current + WINDOW; step++) {
    if (step < 0 || step <= lastUsedStep) continue;
    if (timingSafeEqual(Buffer.from(hotp(key, step)), given)) found = step;
  }
  return found >= 0 ? { ok: true, step: found } : { ok: false };
}

function derivedKey(label: string): Buffer {
  const raw = process.env.EMAIL_ENCRYPTION_KEY;
  if (!raw) throw new Error("EMAIL_ENCRYPTION_KEY non configurata");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error("EMAIL_ENCRYPTION_KEY deve essere 32 byte (base64)");
  }
  return Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), label, 32));
}

export function encryptSecret(secret: string): string {
  const key = derivedKey("totp-v1");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  const enc = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}.${enc.toString("base64")}.${tag.toString("base64")}`;
}

export function decryptSecret(blob: string): string {
  const key = derivedKey("totp-v1");
  const parts = blob.split(".");
  if (parts.length !== 3) throw new Error("Formato cifrato non valido");
  const [iv, data, tag] = parts.map((p) => Buffer.from(p, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  return decipher.update(data).toString("utf8") + decipher.final("utf8");
}

/** `n` codici "XXXXX-XXXXX" da 50 bit ciascuno. */
export function generateRecoveryCodes(n = 10): string[] {
  const codes = new Set<string>();
  while (codes.size < n) {
    let c = "";
    for (let i = 0; i < 10; i++) c += RECOVERY_ALPHABET[randomInt(32)];
    codes.add(`${c.slice(0, 5)}-${c.slice(5)}`);
  }
  return [...codes];
}

/** HMAC-SHA256 (esadecimale) del codice canonico, con chiave "totp-recovery-v1". */
export function hmacRecoveryCode(code: string): string {
  return createHmac("sha256", derivedKey("totp-recovery-v1")).update(code).digest("hex");
}

/** Maiuscole, senza spazi e trattini; null se non e' un codice valido. */
export function normalizeRecoveryCode(input: string): string | null {
  const clean = input.replace(/[\s-]/g, "").toUpperCase();
  if (!RECOVERY_RE.test(clean)) return null;
  return `${clean.slice(0, 5)}-${clean.slice(5)}`;
}

/** QR in SVG generato qui: il segreto non passa per servizi esterni. */
export async function qrSvg(uri: string): Promise<string> {
  return QRCode.toString(uri, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
}
