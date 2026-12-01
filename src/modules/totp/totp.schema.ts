import { z } from "zod";

/** Codice a 6 cifre dell'app: tollera gli spazi che molte app mettono a metà ("123 456"). */
export const totpCodeSchema = z
  .string()
  .max(32)
  .transform((v) => v.replace(/\s+/g, ""))
  .pipe(z.string().regex(/^[0-9]{6}$/));

export const verifyKindSchema = z.enum(["totp", "recovery"]);

/** Dalla forma si capisce quale e': sei cifre (anche con spazi) sono dell'app, il resto e' un codice di recupero. */
export function kindOfCode(code: string): "totp" | "recovery" {
  return /^\d{6}$/.test(code.replace(/\s+/g, "")) ? "totp" : "recovery";
}
