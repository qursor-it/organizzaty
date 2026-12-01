import { createHmac } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import { startSmtpStub } from "../../../e2e/smtp-stub";

/** Helper dei test sul TOTP: il generatore di codici dell'app e lo stub SMTP. Nessun accesso al database. */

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

/** Codice dell'app per il passo `adesso/30s + offset`. */
export function codeFor(secret: string, offset = 0): string {
  const counter = Math.floor(Date.now() / 1000 / 30) + offset;
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", b32decode(secret)).update(msg).digest();
  const off = h[h.length - 1]! & 0x0f;
  const bin = ((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!;
  return String(bin % 1_000_000).padStart(6, "0");
}

/** Sei cifre che nessuno dei tre passi accettati produce. */
export function wrongCode(secret: string): string {
  const right = [-1, 0, 1].map((o) => codeFor(secret, o));
  return ["000000", "111111", "222222", "333333"].find((c) => !right.includes(c))!;
}

export interface Mailbox {
  /** Tutte le email arrivate, decodificate dal quoted-printable. */
  mails(): string[];
  mailsTo(address: string): string[];
  clear(): void;
  close(): Promise<void>;
}

/** Avvia lo stub SMTP e punta il mailer su di lui (variabili d'ambiente finte, tolte da `vi.unstubAllEnvs`). */
export async function startMailbox(): Promise<Mailbox> {
  const dir = mkdtempSync(join(tmpdir(), "totp-"));
  const stub = await startSmtpStub({ dir });
  vi.stubEnv("SMTP_HOST", "127.0.0.1");
  vi.stubEnv("SMTP_PORT", String(stub.port));
  vi.stubEnv("SMTP_SECURE", "false");
  vi.stubEnv("SMTP_USER", "u");
  vi.stubEnv("SMTP_PASSWORD", "p");
  vi.stubEnv("MAIL_FROM", "noreply@qursor.it");
  vi.stubEnv("APP_URL", "https://app.example.it");
  const mails = () =>
    readdirSync(dir)
      .sort()
      .map((f) => readFileSync(join(dir, f), "utf8").replace(/=\r?\n/g, "").replace(/=3D/g, "="));
  return {
    mails,
    mailsTo: (address) => mails().filter((m) => m.includes(address)),
    clear: () => {
      for (const f of readdirSync(dir)) rmSync(join(dir, f));
    },
    close: async () => {
      await stub.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
