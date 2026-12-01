import { createHmac } from "node:crypto";

/**
 * Generatore dei codici TOTP (RFC 6238, SHA-1, 6 cifre, passo di 30 secondi) per gli e2e.
 * Non importa niente dall'app: se il codice dell'app sbagliasse, il test non lo ripeterebbe.
 * `offset` sposta il passo (1 = il successivo): ogni passo si accetta una sola volta, quindi
 * dopo un codice speso si usa il passo seguente, che la finestra di tolleranza accetta.
 */

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function b32decode(s: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s) {
    value = ((value << 5) | B32.indexOf(ch)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function codeFor(secret: string, offset = 0): string {
  const counter = Math.floor(Date.now() / 1000 / 30) + offset;
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const d = createHmac("sha1", b32decode(secret)).update(msg).digest();
  const off = d[d.length - 1]! & 0x0f;
  const bin = ((d[off]! & 0x7f) << 24) | (d[off + 1]! << 16) | (d[off + 2]! << 8) | d[off + 3]!;
  return String(bin % 1_000_000).padStart(6, "0");
}
