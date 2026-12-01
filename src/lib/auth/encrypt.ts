import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function getKey(): Buffer {
  const raw = process.env.EMAIL_ENCRYPTION_KEY;
  if (!raw) throw new Error("EMAIL_ENCRYPTION_KEY non configurata");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error("EMAIL_ENCRYPTION_KEY deve essere 32 byte (base64)");
  }
  return key;
}

/** Sottochiave per un uso diverso dalla cifratura (HMAC della chiave con l'etichetta): la chiave grezza non esce da qui. */
export function deriveSubkey(label: string): Buffer {
  return createHmac("sha256", getKey()).update(label).digest();
}

/**
 * Cifra un testo con AES-256-GCM. Restituisce iv:ciphertext:tag in base64.
 * L'IV è generato random per ogni chiamata.
 */
export function encrypt(plaintext: string): string {
  const key = getKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}.${encrypted.toString("base64")}.${tag.toString("base64")}`;
}

/**
 * Decifra un testo prodotto da encrypt(). Lancia su input malformato o
 * chiave sbagliata (tag auth non valido).
 */
export function decrypt(ciphertext: string): string {
  const key = getKey();
  const parts = ciphertext.split(".");
  if (parts.length !== 3) throw new Error("Formato cifrato non valido");
  const [ivB64, dataB64, tagB64] = parts;
  const iv = Buffer.from(ivB64, "base64");
  const data = Buffer.from(dataB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  decipher.setAuthTag(tag);
  return decipher.update(data).toString("utf8") + decipher.final("utf8");
}
