import { createHash } from "node:crypto";

/**
 * Segreto atteso dalla rotta cron interna. Se `CRON_SECRET` e' impostato vince lui; altrimenti
 * e' `sha256("cron:" + AUTH_SECRET)` in esadecimale, cosi' `AUTH_SECRET` (che firma le sessioni)
 * non passa mai sul filo ne' nella riga di comando del servizio `cron`, che calcola lo stesso
 * hash con `printf 'cron:%s' "$AUTH_SECRET" | sha256sum`. Senza nessuno dei due: `null`.
 */
export function expectedCronSecret(): string | null {
  const dedicated = process.env.CRON_SECRET?.trim();
  if (dedicated) return dedicated;
  // Non si fa il trim: il servizio cron hasha il valore cosi' com'e'.
  const authSecret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!authSecret?.trim()) return null;
  return createHash("sha256").update(`cron:${authSecret}`).digest("hex");
}
