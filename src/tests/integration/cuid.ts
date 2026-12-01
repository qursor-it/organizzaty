import { randomBytes } from "node:crypto";

let counter = 0;

/**
 * Un id nella forma di `@default(cuid())` dello schema (cuid v1: `c`, tempo in
 * base 36, contatore, impronta e casuale, 25 caratteri minuscoli e cifre).
 * Prisma li genera nel motore, e i seed in SQL puro non passano da li': questa
 * ne rispetta la forma, che e' quella che `rewriteMode` riconosce.
 */
export function newCuid(): string {
  const pad = (value: string, size: number) => value.padStart(size, "0").slice(-size);
  const time = Date.now().toString(36);
  counter = (counter + 1) % 1679616;
  const fingerprint = pad(process.pid.toString(36), 2) + pad("host", 2);
  const random = [...randomBytes(8)].map((b) => (b % 36).toString(36)).join("");
  return `c${time}${pad(counter.toString(36), 4)}${fingerprint}${random}`.slice(0, 25).padEnd(25, "0");
}
