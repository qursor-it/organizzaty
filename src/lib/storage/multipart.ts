import { ValidationError } from "@/lib/errors";

/** Tipi e limiti comuni del caricamento a parti (importazione cloud, C3). */

/** Parte da 16 MB a 128 MB (il minimo di S3 sarebbe 5 MB): 20 GB sono circa 1.300 parti. */
export const MIN_PART_BYTES = 16 * 1024 * 1024;
export const MAX_PART_BYTES = 128 * 1024 * 1024;
/** Limite di S3. */
export const MAX_PARTS = 10_000;

export interface MultipartPart {
  partNumber: number;
  etag: string;
}

export interface PresignedPart {
  url: string;
  headers?: Record<string, string>;
}

/** Ordina le parti per numero e rifiuta elenchi vuoti, troppo lunghi, con doppioni o buchi (1..N). */
export function sortAndValidateParts(parts: MultipartPart[]): MultipartPart[] {
  const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
  if (sorted.length === 0 || sorted.length > MAX_PARTS) {
    throw new ValidationError("Elenco di parti non valido");
  }
  sorted.forEach((part, i) => {
    if (part.partNumber !== i + 1) {
      throw new ValidationError(`Parte ${i + 1} mancante o doppia (trovata ${part.partNumber})`);
    }
  });
  return sorted;
}
