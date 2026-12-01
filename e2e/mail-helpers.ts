import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";

/** Lettura delle email che lo stub SMTP (e2e/smtp-stub.ts) ha scritto in una cartella. */

/** Decodifica quoted-printable: nodemailer spezza le righe lunghe con "=" a capo. */
function decodeQuotedPrintable(raw: string): string {
  return raw
    .replace(/=\r?\n/g, "")
    .replace(/=([0-9A-F]{2})/gi, (_m, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

export function emailsTo(dir: string, address: string): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".eml"))
    .map((f) => decodeQuotedPrintable(readFileSync(join(dir, f), "utf8")))
    .filter((m) => new RegExp(`^To:.*${address}`, "mi").test(m));
}

/** Aspetta che arrivi almeno un'email per l'indirizzo e restituisce l'ultima. */
export async function waitForEmail(dir: string, address: string): Promise<string> {
  let body = "";
  await expect(async () => {
    const found = emailsTo(dir, address);
    expect(found.length).toBeGreaterThan(0);
    body = found[found.length - 1]!;
  }).toPass({ timeout: 30_000, intervals: [500] });
  return body;
}

/** Aspetta che per l'indirizzo siano arrivate almeno `count` email e restituisce l'ultima. */
export async function waitForEmailCount(dir: string, address: string, count: number): Promise<string> {
  let body = "";
  await expect(async () => {
    const found = emailsTo(dir, address);
    expect(found.length).toBeGreaterThanOrEqual(count);
    body = found[found.length - 1]!;
  }).toPass({ timeout: 30_000, intervals: [500] });
  return body;
}
