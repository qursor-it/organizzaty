import type { NextConfig } from "next";
import { buildContentSecurityPolicy } from "./src/lib/csp";

/** Header di sicurezza applicati a tutte le risposte (la CSP e' costruita in src/lib/csp.ts). */
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "Content-Security-Policy",
    value: buildContentSecurityPolicy(),
  },
];

/**
 * Header per le route che servono BYTE di file. Identici a quelli globali MA
 * senza `X-Frame-Options` e `Content-Security-Policy`: quelle route li
 * impostano da sé in base al tipo di contenuto, e per gli header che entrambe
 * le regole definiscono **vince questa configurazione**, che sostituisce il
 * valore scritto dal route handler (non si sommano, e il browser non ne
 * interseca due). Senza l'esclusione la CSP della route non arriverebbe mai al
 * client.
 *
 * Chi ne ha bisogno, e perché:
 *  - allegati (`preview`, `download`): la regola globale
 *    `frame-ancestors 'none'` + `X-Frame-Options: DENY` bloccherebbe
 *    l'<iframe> same-origin dell'anteprima PDF;
 *  - download del link pubblico `/s/<token>/download/<id>`: la route serve file
 *    caricati da umani a destinatari esterni e vuole la sua
 *    `default-src 'none'; sandbox`, molto più stretta della globale.
 */
const fileResponseSecurityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
];

/**
 * Pagine che portano un token nell'indirizzo (recupero password, inviti): il browser non deve
 * mandarlo come Referer a nessuno ne' tenerlo in cache. Vanno dopo `securityHeaders`: a parita'
 * di chiave vince l'ultima regola.
 */
const tokenPageHeaders = [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "no-store" },
];

const nextConfig: NextConfig = {
  // Lo standalone serve all'immagine Docker.
  output: process.env.NEXT_STANDALONE === "false" ? undefined : "standalone",
  // NEXT_DIST_DIR serve agli e2e: il secondo server di sviluppo (senza SMTP, vedi
  // playwright.config.ts) non deve dividere la cartella di build con il primo.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Lint e typecheck NON girano dentro `next build`: li fa già (una volta sola)
  // lo stage `checks` del Dockerfile, che il Jenkinsfile esegue come Quality
  // Gate PRIMA della build delle immagini. Senza questi flag `next build`
  // rifarebbe entrambi su ~1100 file — minuti duplicati a ogni deploy.
  // Attenzione in locale: `pnpm build` da solo non valida più nulla, usare
  // `pnpm lint` / `pnpm typecheck` (o `pnpm test:all`).
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: true },
  // La cache persistente di webpack e' il picco di RAM della build (misurato:
  // 3,9 GB -> 2,7 GB senza, e piu' veloce a freddo). Con una funzione `webpack`
  // custom Next spegne il build worker: lo riattiviamo esplicitamente.
  webpack(config) {
    config.cache = false;
    return config;
  },
  experimental: {
    webpackBuildWorker: true,
    // Router cache per le pagine dinamiche: tornare a una pagina appena vista
    // (es. paginazione avanti/indietro) riusa il render per 30s invece di
    // rifare tutte le query. Le mutation invalidano comunque via revalidatePath.
    staleTimes: { dynamic: 30 },
    serverActions: {
      // Le Server Action (form upload incluso) hanno un limite body di 1MB di
      // default: lo allineiamo al limite upload (50MB, `MAX_UPLOAD_BYTES`) con
      // un po' di margine.
      bodySizeLimit: "52mb",
      // Origini consentite per le Server Action. Necessario quando l'app è
      // raggiunta da un host diverso da quello del server (reverse proxy,
      // dominio, IP di rete, porta pubblicata diversa): senza, il POST viene
      // rifiutato in silenzio e il form "non fa nulla". Valorizza
      // SERVER_ACTIONS_ALLOWED_ORIGINS con una lista separata da virgole, es:
      // "organizzaty.example.com,localhost:3000".
      ...(process.env.SERVER_ACTIONS_ALLOWED_ORIGINS
        ? {
            allowedOrigins: process.env.SERVER_ACTIONS_ALLOWED_ORIGINS.split(",")
              .map((o) => o.trim())
              .filter(Boolean),
          }
        : {}),
    },
  },
  // La pagina di blocco vive fuori dal layout della dashboard (che per un'azienda
  // bloccata reindirizza proprio a lei): l'indirizzo che si vede resta
  // /dashboard/bloccato, la pagina e' in src/app/(blocco)/bloccato. `beforeFiles`
  // perche' il catch-all della dashboard le passerebbe davanti.
  async rewrites() {
    return {
      beforeFiles: [{ source: "/dashboard/bloccato", destination: "/bloccato" }],
      afterFiles: [],
      fallback: [],
    };
  },
  async headers() {
    return [
      // Le route che servono byte di file gestiscono da sé CSP e framing (vedi
      // `fileResponseSecurityHeaders`): vanno escluse dalla regola globale, o
      // sarebbe questa a sovrascrivere i loro header invece del contrario.
      // L'esclusione NON tocca la pagina `/s/<token>`, solo il suo download.
      {
        source: "/((?!api/v1/attachments/|s/[^/]+/download/).*)",
        headers: securityHeaders,
      },
      { source: "/api/v1/attachments/:path*", headers: fileResponseSecurityHeaders },
      { source: "/s/:token/download/:path*", headers: fileResponseSecurityHeaders },
      { source: "/reimposta-password/:path*", headers: tokenPageHeaders },
      { source: "/invito/:path*", headers: tokenPageHeaders },
      { source: "/registrati/conferma/:token*", headers: tokenPageHeaders },
      // Link pubblici delle condivisioni (pagina e download): il token non va in Referer né in cache.
      { source: "/s/:path*", headers: tokenPageHeaders },
      // La board è uno strumento interno: nessuna risposta (pagine, API, file) va indicizzata. Header
      // e non `robots.txt` con Disallow: il crawler deve poter leggere il noindex, altrimenti può
      // indicizzare l'indirizzo nudo trovato altrove.
      { source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }] },
    ];
  },
};

export default nextConfig;
