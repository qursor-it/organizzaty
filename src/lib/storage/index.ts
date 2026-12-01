import path from "node:path";
import { StorageUnavailableError } from "@/lib/errors";
import { LocalFileStorageProvider } from "./local";
import { S3StorageProvider } from "./s3";
import type { StorageProvider } from "./types";

export type { StorageBackend, StorageProvider } from "./types";

/**
 * Una variabile dello storage che manca è un archivio non configurato: 503
 * con un messaggio chiaro, non un 500. Il nome della variabile non è un
 * segreto e dice a chi gestisce l'installazione cosa manca.
 */
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new StorageUnavailableError(`Archivio dei file non configurato (manca ${name}).`);
  return value;
}

/**
 * L'unico punto in cui si sceglie lo storage: HUB_FILES_DIR (cartella su
 * disco, percorso assoluto) se impostata, altrimenti S3. I service non sanno quale
 * provider c'e': il provider dice il suo `backend`, che finisce nelle righe dei file.
 */
export function createStorageProvider(): StorageProvider {
  const dir = process.env.HUB_FILES_DIR;
  if (dir) {
    if (!path.isAbsolute(dir)) throw new StorageUnavailableError("HUB_FILES_DIR deve essere un percorso assoluto.");
    return new LocalFileStorageProvider(dir);
  }
  return new S3StorageProvider({
    endpoint: requireEnv("S3_ENDPOINT"),
    region: process.env.S3_REGION || "us-east-1",
    bucket: requireEnv("S3_BUCKET"),
    accessKeyId: requireEnv("S3_ACCESS_KEY_ID"),
    secretAccessKey: requireEnv("S3_SECRET_ACCESS_KEY"),
    publicBaseUrl: process.env.S3_PUBLIC_BASE_URL,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false",
  });
}

export function isStorageReady(): boolean {
  try {
    createStorageProvider();
    return true;
  } catch {
    return false;
  }
}

function safeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "");
}

/**
 * Prefisso delle chiavi nuove di un'azienda: `org/<organizationId>/`.
 *
 * Serve all'ordine sullo storage, alla cancellazione di un'azienda (C2) e al
 * calcolo dello spazio. NON è un controllo d'accesso: la chiave sta nella riga
 * che lo scrive e la riga la filtra l'estensione di Prisma. I file esistenti non
 * si rinominano (design 7.7): chi legge usa la chiave salvata nella riga, con o
 * senza prefisso.
 *
 * Un id con caratteri fuori da `[A-Za-z0-9_-]` si rifiuta invece di sanificarlo:
 * togliere i caratteri farebbe collidere due aziende diverse sullo stesso prefisso.
 */
export function organizationKeyPrefix(organizationId: string): string {
  if (!organizationId || safeSegment(organizationId) !== organizationId) {
    throw new Error("Azienda non valida per la chiave dello storage");
  }
  return `org/${organizationId}/`;
}

/**
 * Chiave dell'oggetto sullo storage. `entityType` null = caricamento diretto
 * (nessuna entità collegata): finisce sotto `files/`, che tiene l'area
 * documentale separata dai file delle entità. Tutto sotto `org/<azienda>/`.
 */
export function generateStorageKey(
  organizationId: string,
  entityType: string | null,
  fileName: string,
  clientId?: string,
): string {
  const ext = fileName.includes(".")
    ? fileName.slice(fileName.lastIndexOf(".")).toLowerCase().replace(/[^.a-z0-9]/g, "")
    : "";
  const cid = clientId ? safeSegment(clientId) : "";
  const folder = entityType === null
    ? "files"
    : cid
      ? `clients/${cid}`
      : safeSegment(entityType) || "misc";
  return `${organizationKeyPrefix(organizationId)}${folder}/${crypto.randomUUID()}${ext}`;
}

/** Nome file sicuro dentro una chiave: niente separatori, niente risalite. */
function safeFileName(fileName: string): string {
  const cleaned = fileName.replace(/[^a-zA-Z0-9_.-]/g, "").replace(/\.{2,}/g, ".");
  return cleaned.replace(/^\.+/, "") || "file";
}

/** Estensione del logo di brand a partire dal MIME (lista chiusa, vedi BRAND_LOGO_MIME_TYPES). */
const BRAND_LOGO_EXTENSIONS: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/svg+xml": ".svg",
};

/**
 * Chiave del logo della board: `org/<azienda>/settings/brand-logo-{uuid}{ext}`.
 *
 * L'UUID c'è perché la chiave non deve essere riusata: sostituire il logo
 * scrive un file NUOVO e cancella il vecchio dopo, così una richiesta in volo
 * sul file precedente non trova un oggetto mezzo sovrascritto. È anche il
 * marcatore di versione che finisce nell'URL e scavalca la cache del browser.
 */
export function brandLogoKey(organizationId: string, mimeType: string): string {
  const ext = BRAND_LOGO_EXTENSIONS[mimeType.toLowerCase()] ?? ".bin";
  return `${organizationKeyPrefix(organizationId)}settings/brand-logo-${crypto.randomUUID()}${ext}`;
}

/**
 * Chiave della firma di un utente: `org/<azienda>/users/{userId}/signature-{uuid}{ext}`.
 * Stessa logica del logo di brand (chiave mai riusata, UUID come marcatore di
 * versione nell'URL), stessa lista chiusa di estensioni. La firma è dell'utente
 * ma si scrive nell'azienda in cui la carica.
 */
export function userSignatureKey(organizationId: string, userId: string, mimeType: string): string {
  const ext = BRAND_LOGO_EXTENSIONS[mimeType.toLowerCase()] ?? ".bin";
  return `${organizationKeyPrefix(organizationId)}users/${safeSegment(userId)}/signature-${crypto.randomUUID()}${ext}`;
}

/**
 * Chiave di un file appartenente a una VERSIONE di preventivo:
 * `org/<azienda>/quotes/{quoteId}/versions/{n}/{fileName}`.
 *
 * Diversa da `generateStorageKey` di proposito: lì la chiave è un UUID, qui
 * deve essere DERIVABILE. La rigenerazione del PDF di una versione riparte
 * dallo snapshot e deve ricalcolare le stesse identiche chiavi, e un prefisso
 * parlante rende leggibile (e cancellabile in blocco) tutto ciò che appartiene
 * a una versione. Le scritture sono quindi idempotenti: stesso input, stessa
 * chiave, sovrascrittura.
 *
 * `scope` è l'azienda per le versioni nuove e `null` per quelle nate prima
 * della multi-azienda, le cui copie stanno già sotto `quotes/...` senza
 * prefisso (vedi keyScopeOfSnapshot in modules/quotes/quote-version.keys.ts).
 */
export function quoteVersionAssetKey(
  scope: string | null,
  quoteId: string,
  versionNumber: number,
  fileName: string,
): string {
  const n = Math.trunc(versionNumber);
  const prefix = scope === null ? "" : organizationKeyPrefix(scope);
  return `${prefix}quotes/${safeSegment(quoteId)}/versions/${n}/${safeFileName(fileName)}`;
}
