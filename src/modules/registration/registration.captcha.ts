/**
 * CAPTCHA della registrazione, predisposto e spento. Si accende solo con `CAPTCHA_PROVIDER=turnstile` e le due
 * chiavi (`CAPTCHA_SITE_KEY`, `CAPTCHA_SECRET_KEY`); in ogni altro caso `verifyCaptcha` torna `true` senza rete.
 * Le variabili si leggono a ogni chiamata (runtime): si accende senza ricompilare. La chiave segreta resta qui,
 * lato server; al client arriva solo la chiave del sito, come prop dalla pagina.
 */

import { CAPTCHA_CSP_ORIGIN } from "@/lib/csp";

const SITEVERIFY_URL = `${CAPTCHA_CSP_ORIGIN}/turnstile/v0/siteverify`;
const TIMEOUT_MS = 5000;
/** Un token Turnstile e' lungo al massimo 2048 caratteri. */
const MAX_TOKEN_LENGTH = 2048;

let warned = false;
/** Un solo avviso per processo, senza mai stampare le chiavi. */
function warnOff(reason: string): void {
  if (warned) return;
  warned = true;
  console.warn(`[registration] CAPTCHA spento: ${reason}`);
}
/** Solo per i test. */
export function resetCaptchaWarning(): void {
  warned = false;
}

function config(): { siteKey: string; secretKey: string } | null {
  const provider = process.env.CAPTCHA_PROVIDER?.trim().toLowerCase() ?? "";
  if (!provider) return null;
  if (provider !== "turnstile") {
    warnOff("CAPTCHA_PROVIDER ha un valore sconosciuto (l'unico previsto e' turnstile)");
    return null;
  }
  const siteKey = process.env.CAPTCHA_SITE_KEY?.trim();
  const secretKey = process.env.CAPTCHA_SECRET_KEY?.trim();
  if (!siteKey || !secretKey) {
    warnOff(`manca ${!siteKey ? "CAPTCHA_SITE_KEY" : "CAPTCHA_SECRET_KEY"}`);
    return null;
  }
  return { siteKey, secretKey };
}

export function isCaptchaEnabled(): boolean {
  return config() !== null;
}

/** La chiave pubblica del widget, o `null` se il CAPTCHA e' spento. */
export function captchaSiteKey(): string | null {
  return config()?.siteKey ?? null;
}

/**
 * Verifica il token del widget. Spento: `true` senza chiamate. Acceso: fallisce chiuso (token mancante,
 * scaduto, errore di rete, risposta strana o oltre i 5 secondi danno `false`).
 */
export async function verifyCaptcha(token: unknown, ip: string): Promise<boolean> {
  const cfg = config();
  if (!cfg) return true;
  if (typeof token !== "string" || !token.trim() || token.length > MAX_TOKEN_LENGTH) return false;

  const body = new URLSearchParams({ secret: cfg.secretKey, response: token });
  if (ip && ip !== "unknown") body.set("remoteip", ip);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(SITEVERIFY_URL, { method: "POST", body, signal: controller.signal });
    if (!res.ok) return false;
    const json: unknown = await res.json();
    return typeof json === "object" && json !== null && (json as { success?: unknown }).success === true;
  } catch (error) {
    // Solo il tipo dell'errore: il messaggio potrebbe contenere pezzi della richiesta.
    console.error("[registration] verifica CAPTCHA non riuscita:", error instanceof Error ? error.name : "errore");
    return false;
  } finally {
    clearTimeout(timer);
  }
}
