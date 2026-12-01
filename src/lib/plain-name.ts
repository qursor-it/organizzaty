import { z } from "zod";

/**
 * Regole sui nomi che finiscono nel testo di un'email a chi potrebbe non aver chiesto nulla (nome
 * della persona e dell'azienda): lunghezza limitata, niente a capo ne' caratteri di controllo o
 * invisibili, niente indirizzi web ne' email (non devono diventare un vettore di spam). Le usano
 * la registrazione, gli inviti, il profilo e il nome dell'azienda.
 */

export const NAME_MAX = 100;
export const ORGANIZATION_NAME_MAX = 120;

// \p{Cf} scarta anche lo ZWNJ usato in alcuni nomi non latini: scelta accettata.
const CONTROL_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const WEB_ADDRESS =
  /(?:[a-z][a-z0-9+.-]*:\/\/|www\.|@|\/\/|[\p{L}\p{N}-]\.(?:com|it|net|org|eu|info|io|co|biz|xyz|ru|cn|top|click|link|site|online|app|dev|me|shop|ly|ws|tk|cc)(?![\p{L}\p{N}]))/iu;

/** Un nome di persona o azienda: una riga, senza indirizzi web. */
export function plainName(label: string, max: number) {
  return z
    .string({ required_error: `${label} obbligatorio`, invalid_type_error: `${label} obbligatorio` })
    .transform((s) => s.trim())
    .pipe(
      z
        .string()
        .min(1, `${label} obbligatorio`)
        .max(max, `${label}: al massimo ${max} caratteri`)
        .refine((s) => !CONTROL_CHARS.test(s), `${label} contiene caratteri non ammessi`)
        .refine((s) => !WEB_ADDRESS.test(s), `${label} non puo' contenere indirizzi web`),
    )
    .transform((s) => s.replace(/ {2,}/g, " "));
}
