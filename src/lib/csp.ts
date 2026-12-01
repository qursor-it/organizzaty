/**
 * Origine del CAPTCHA (Turnstile), l'unica del progetto: la usano la CSP, la verifica lato server e il widget.
 * Sta qui perche' `next.config.ts` e il middleware importano questo file e devono restare senza dipendenze dell'app.
 */
export const CAPTCHA_CSP_ORIGIN = "https://challenges.cloudflare.com";

/**
 * La Content-Security-Policy globale. CSP volutamente conservativa: blocca framing, plugin e base-uri senza
 * imporre script-src restrittivo (Next usa script inline a runtime), cosi' non rompe l'app ma mitiga
 * clickjacking/MIME-sniffing. 'unsafe-eval' in script-src e' abilitato solo in sviluppo (HMR/React Refresh).
 *
 * `captcha`: aggiunge l'origine del CAPTCHA a `script-src`, `frame-src` e `connect-src`. Lo chiede solo il
 * middleware, a runtime, per la sola pagina `/registrati` e solo con il CAPTCHA acceso.
 */
/**
 * Origine dello storage S3: il browser vi carica direttamente le parti dell'importazione (PUT con link firmato,
 * cross-origin).
 */
function storageOrigin(): string | null {
  if (!process.env.S3_ENDPOINT) return null;
  try {
    const url = new URL(process.env.S3_ENDPOINT);
    // Indirizzi virtual-host (S3_FORCE_PATH_STYLE=false): il browser scrive su <bucket>.<host>, non sull'endpoint nudo.
    if (process.env.S3_FORCE_PATH_STYLE === "false" && process.env.S3_BUCKET) {
      return `${url.protocol}//${process.env.S3_BUCKET}.${url.host}`;
    }
    return url.origin;
  } catch {
    return null;
  }
}

export function buildContentSecurityPolicy(options: { captcha?: boolean; storage?: boolean } = {}): string {
  const extra = options.captcha ? [CAPTCHA_CSP_ORIGIN] : [];
  const scriptSrc = ["'self'", "'unsafe-inline'", ...(process.env.NODE_ENV === "production" ? [] : ["'unsafe-eval'"]), ...extra];
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "img-src 'self' data: blob: https:",
    "style-src 'self' 'unsafe-inline'",
    `script-src ${scriptSrc.join(" ")}`,
    // Senza CAPTCHA nessun frame-src esplicito: cade su `default-src 'self'`.
    ...(extra.length ? [`frame-src 'self' ${extra.join(" ")}`] : []),
    // COLLAB_WS_ORIGIN: origine extra per il websocket del sidecar Hocuspocus
    // (editing collaborativo realtime). Vuoto in prod (same-origin dietro
    // reverse proxy su /collab, vedi docs/collab-deploy.md); in dev è un
    // origin diverso (localhost:4366) quindi va aggiunto esplicitamente.
    `connect-src ${["'self'", process.env.COLLAB_WS_ORIGIN, ...(options.storage ? [storageOrigin()] : []), ...extra].filter(Boolean).join(" ")}`,
    "font-src 'self' data:",
  ].join("; ");
}
