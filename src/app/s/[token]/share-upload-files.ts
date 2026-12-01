import { formatBytes } from "@/lib/format-size";
import {
  ALLOWED_MIME_TYPES,
  normalizeMimeType,
} from "@/modules/attachments/attachment.schema";

/**
 * Selezione dei file del modulo di invio pubblico: regole pure, senza React e
 * senza DOM, così si possono provare davvero (il resto del componente è stato
 * e chiamate di rete).
 *
 * È una CORTESIA, non un controllo di sicurezza: gli stessi limiti — tetto di
 * file per invio, dimensione massima, whitelist MIME, corrispondenza fra tipo
 * dichiarato e magic bytes — valgono di nuovo, e sul serio, nel service. Qui
 * servono a non far caricare 50MB a chi ha scelto il file sbagliato e a dirgli
 * subito perché.
 *
 * Il modulo importato è `attachment.schema`, che non legge il DB e non tocca
 * `process.env` se non per `MAX_UPLOAD_BYTES` (che il componente riceve come
 * prop dal server, mai da qui): è già importato da componenti client del
 * gestionale per la stessa ragione.
 */

/** Il minimo che serve di un `File`, così i test non costruiscono dei `File`. */
export interface PickedFile {
  name: string;
  size: number;
  type: string;
}

export interface RejectedFile {
  name: string;
  reason: string;
}

export interface FileSelection<T extends PickedFile> {
  accepted: T[];
  rejected: RejectedFile[];
}

export interface FileSelectionLimits {
  maxFiles: number;
  maxBytes: number;
}

/**
 * Estensioni della whitelist MIME, aggiunte all'attributo `accept` del file
 * picker: i browser filtrano la finestra di scelta per tipo dichiarato dal
 * sistema operativo, e su Windows un .zip si presenta come
 * `application/x-zip-compressed` (alias che il server normalizza, ma che il
 * picker non conosce). Con anche le estensioni, un file valido non risulta mai
 * ingrigito.
 */
const ACCEPT_EXTENSIONS = [
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".txt",
  ".csv",
  ".zip",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
];

/** Valore dell'attributo `accept` dell'input file. */
export const UPLOAD_ACCEPT = [...ALLOWED_MIME_TYPES, ...ACCEPT_EXTENSIONS].join(",");

/** Due file sono lo stesso file se coincidono nome e dimensione. */
function identity(file: PickedFile): string {
  return `${file.name}:${file.size}`;
}

/**
 * Aggiunge `incoming` a una selezione esistente applicando i limiti, e
 * restituisce anche gli scarti con il MOTIVO: un file che sparisce dalla lista
 * senza spiegazione è il modo migliore per far credere a un esterno di aver
 * inviato qualcosa che non è mai partito.
 *
 * L'ordine dei controlli non è casuale: il tetto sul NUMERO di file è l'ultimo,
 * così un file invalido non occupa uno dei posti disponibili e il motivo
 * mostrato è sempre quello specifico del file, non "siamo al completo".
 */
export function selectUploadFiles<T extends PickedFile>(
  current: readonly T[],
  incoming: readonly T[],
  limits: FileSelectionLimits,
): FileSelection<T> {
  const accepted: T[] = [];
  const rejected: RejectedFile[] = [];
  const seen = new Set(current.map(identity));
  let room = limits.maxFiles - current.length;

  for (const file of incoming) {
    if (seen.has(identity(file))) {
      rejected.push({ name: file.name, reason: "Già selezionato" });
      continue;
    }
    if (file.size <= 0) {
      rejected.push({ name: file.name, reason: "File vuoto" });
      continue;
    }
    if (file.size > limits.maxBytes) {
      rejected.push({
        name: file.name,
        reason: `Troppo grande (massimo ${formatBytes(limits.maxBytes)})`,
      });
      continue;
    }
    if (!ALLOWED_MIME_TYPES.has(normalizeMimeType(file.type))) {
      rejected.push({ name: file.name, reason: "Tipo di file non consentito" });
      continue;
    }
    if (room <= 0) {
      rejected.push({
        name: file.name,
        reason: `Massimo ${limits.maxFiles} file per invio`,
      });
      continue;
    }

    seen.add(identity(file));
    accepted.push(file);
    room -= 1;
  }

  return { accepted, rejected };
}
