/** Tetto assoluto dell'archivio: 20 GB, sovrascrivibile con `HUB_IMPORT_MAX_BYTES`. */
export const IMPORT_DEFAULT_MAX_BYTES = 20 * 1024 ** 3;

export function importMaxBytes(): number {
  const n = Number(process.env.HUB_IMPORT_MAX_BYTES);
  return Number.isFinite(n) && n > 0 ? n : IMPORT_DEFAULT_MAX_BYTES;
}
