/**
 * Asset della STAMPA di un preventivo: font e immagini letti dal disco e
 * trasformati in data-URI.
 *
 * Vive qui e non in `src/lib/quote-doc/` per una ragione precisa: quel
 * pacchetto è framework-free e viene importato anche dal browser (l'anteprima
 * dell'editor lo ricarica a ogni battuta), quindi non può contenere `fs`,
 * `path` né percorsi del server. Questo modulo è invece SOLO server: lo usa la
 * generazione delle versioni.
 *
 * Perché data-URI e non URL: il documento mandato al sidecar deve essere
 * autoportante. Il sidecar è un container separato, senza accesso al nostro
 * disco e senza rete verso l'app — se il CSS chiedesse `/fonts/...` il PDF
 * uscirebbe con i font di sistema, e in silenzio.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { quoteDocFontSources, type QuoteDocFontKey } from "@/lib/quote-doc/fonts";
import type { QuoteDocFontSource } from "@/lib/quote-doc/types";

/** Radice dei file statici serviti dall'app. */
const PUBLIC_DIR = path.join(process.cwd(), "public");

/**
 * MIME per estensione: l'unico modo di saperlo per un file del bundle.
 * `.woff2` sta qui perché anche i font passano dallo stesso lettore.
 */
const MIME_BY_EXTENSION: Record<string, string> = {
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
};

/** Estensione da usare nel nome file di una copia, a partire dal MIME. */
const EXTENSION_BY_MIME: Record<string, string> = {
  "image/svg+xml": ".svg",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
};

/** `.png` per un MIME noto, `.bin` per qualunque altra cosa (mai vuoto). */
export function extensionForMimeType(mimeType: string): string {
  return EXTENSION_BY_MIME[mimeType.toLowerCase()] ?? ".bin";
}

/** Byte + MIME → sorgente pronta per `<img src>`. */
export function toDataUri(data: Buffer, mimeType: string): string {
  return `data:${mimeType};base64,${data.toString("base64")}`;
}

/**
 * Percorso `/qualcosa.png` servito da `public/` → contenuto su disco.
 *
 * Allowlist stretta sul percorso e verifica che la risoluzione resti dentro
 * `public/`: la sorgente è il campo `brandLogoUrl` delle impostazioni, che un
 * owner scrive a mano — un `../../.env` non deve poter diventare il logo del
 * preventivo. Qualunque cosa non combaci torna `null`: il documento esce col
 * nome dell'emittente al posto del marchio, non con un errore.
 */
export async function readPublicAsset(
  urlPath: string,
): Promise<{ data: Buffer; mimeType: string } | null> {
  if (!/^\/[a-zA-Z0-9/_-]+\.[a-zA-Z0-9]+$/.test(urlPath)) return null;
  const mimeType = MIME_BY_EXTENSION[path.extname(urlPath).toLowerCase()];
  if (!mimeType) return null;

  const resolved = path.resolve(PUBLIC_DIR, `.${urlPath}`);
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) {
    return null;
  }
  try {
    return { data: await readFile(resolved), mimeType };
  } catch {
    return null;
  }
}

/**
 * Font del documento in stampa: gli stessi file dell'anteprima
 * (`public/fonts/quote-doc/`), incorporati nel CSS come data-URI.
 *
 * Letti una sola volta per processo e per font: sono ~300 KB che non cambiano
 * mai, e una generazione di PDF non deve pagare quattro letture di disco.
 */
const fontSourcesCache = new Map<QuoteDocFontKey, Promise<QuoteDocFontSource[]>>();

export function pdfFontSources(fontKey: QuoteDocFontKey): Promise<QuoteDocFontSource[]> {
  const cached = fontSourcesCache.get(fontKey);
  if (cached) return cached;
  const loading = Promise.all(
    quoteDocFontSources(fontKey).map(async (font) => {
      const file = await readPublicAsset(font.src);
      // Font mancante (copia postinstall non eseguita): si lascia la sorgente
      // dell'anteprima. Il sidecar non la troverà e userà il fallback di
      // sistema — un PDF meno bello, non un PDF mancato. Ma non in silenzio:
      // in un'immagine Docker senza font è l'unico indizio.
      if (!file) {
        console.warn(`[quote-pdf] font mancante: ${font.src}, uso il fallback di sistema`);
        return font;
      }
      return { ...font, src: `data:font/woff2;base64,${file.data.toString("base64")}` };
    }),
  ).catch((error) => {
    // Nessuna cache di un fallimento: al prossimo tentativo si riprova.
    fontSourcesCache.delete(fontKey);
    throw error;
  });
  fontSourcesCache.set(fontKey, loading);
  return loading;
}
