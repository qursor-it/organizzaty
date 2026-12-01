/**
 * Formattazione delle dimensioni dei file.
 *
 * `formatSize` è la funzione storica della sezione allegati (B/KB/MB), estratta
 * qui — a comportamento invariato — perché serviva anche alla pagina Gestione
 * File. `formatBytes` la estende a GB/TB: i totali dello spazio occupato e la
 * quota di spazio dell'azienda si misurano in gigabyte, e "51200.0 MB" non è una
 * cosa che si legge.
 */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Unità oltre il megabyte, in scala 1024. */
const LARGE_UNITS = ["MB", "GB", "TB"] as const;

/** Come `formatSize`, ma prosegue oltre i MB invece di fermarsi lì. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return formatSize(bytes);
  let value = bytes / (1024 * 1024);
  let unit = 0;
  while (value >= 1024 && unit < LARGE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${LARGE_UNITS[unit]}`;
}

/**
 * Per i messaggi all'utente: virgola decimale e niente ",0" finale ("9,8 GB", "10 GB").
 * Le unita' sono quelle di `formatBytes`.
 */
export function formatBytesReadable(bytes: number): string {
  return formatBytes(bytes).replace(/\.0(?= )/, "").replace(".", ",");
}
