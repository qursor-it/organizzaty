import { isHttpsUrl } from "@/lib/https-url";

/** URL assoluto di una pagina dell'app (per link in notifiche esterne, es. Discord). */
export function appUrl(path: string): string {
  const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

/**
 * Gli indirizzi dei link nelle email: https e un nome pubblico, mai la macchina di sviluppo.
 * Legge APP_URL senza ripiego su localhost (`appUrl` qui sopra ripiega, le email no).
 */
export function publicAppUrlOk(): boolean {
  const base = (process.env.APP_URL ?? "").trim().replace(/\/+$/, "");
  if (!base || !isHttpsUrl(base)) return false;
  const host = new URL(base).hostname.toLowerCase();
  return !(host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "[::1]");
}
