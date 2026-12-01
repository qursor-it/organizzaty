import DOMPurify from "isomorphic-dompurify";
import { ALLOWED_ATTR, ALLOWED_SCHEMES, ALLOWED_TAGS } from "@/lib/collab/sanitize-config";

/**
 * Sanitizzazione lato client dei contenuti rich-text, da usare SEMPRE prima di
 * un `dangerouslySetInnerHTML`.
 *
 * L'HTML salvato è già sanitizzato a monte (dal sidecar collaborativo, vedi
 * services/collab/hooks.ts, o da `quote.sanitize.ts` per il documento
 * preventivo), ma questo resta il catch-all difensivo: contenuto scritto via
 * API dirette o righe legacy può essere entrato in colonna senza passare da
 * nessuno dei due. Stessa allowlist condivisa (`sanitize-config.ts`, fonte di
 * verità unica).
 *
 * Estratto da `rich-content.tsx` quando l'anteprima del preventivo è diventata
 * un secondo punto di iniezione: la regola di sicurezza deve stare in un posto
 * solo, non essere ricopiata a ogni nuovo consumatore.
 */

/**
 * Pattern degli schemi URL ammessi per attributi come `a[href]`, costruito
 * dalla stessa allowlist condivisa (`ALLOWED_SCHEMES`) — stessa forma del
 * default DOMPurify (`node_modules/dompurify/dist/purify.cjs`,
 * `ALLOWED_URI_REGEXP`), ma ristretto agli schemi effettivamente ammessi
 * invece del default di libreria (che include `tel:`, `sms:`, ecc.). Le
 * ultime due alternative lasciano passare gli URL relativi (nessuno schema),
 * coerente con `allowedSchemes` di sanitize-html lato sidecar, che non
 * blocca i relativi.
 */
const ALLOWED_URI_REGEXP = new RegExp(
  `^(?:(?:${ALLOWED_SCHEMES.join("|")}):|[^a-z]|[a-z+.\\-]+(?:[^a-z+.\\-:]|$))`,
  "i",
);

/** Attributi ammessi, appiattiti: DOMPurify (a differenza di sanitize-html) non supporta un allowlist per-tag. */
const FLAT_ALLOWED_ATTR = Array.from(new Set(Object.values(ALLOWED_ATTR).flat()));

export function sanitizeRichHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: FLAT_ALLOWED_ATTR,
    ALLOWED_URI_REGEXP,
  });
}

/** Variante per i campi opzionali: `null`/vuoto restano `null`. */
export function sanitizeOptionalRichHtml(
  html: string | null | undefined,
): string | null {
  if (!html) return null;
  return sanitizeRichHtml(html) || null;
}
