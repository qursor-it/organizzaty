import crypto from "node:crypto";

/**
 * Token monouso per inviti e recupero della password: 32 byte casuali in
 * base64url (43 caratteri). L'entropia e' alta, quindi basta uno sha256 senza
 * sale (come `ApiToken`): nel database sta solo l'hash.
 */
export function generateToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/** sha256 esadecimale del token (64 caratteri). */
export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}
