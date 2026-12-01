/**
 * Modelli che si possono scrivere anche con l'azienda bloccata: l'audit e le notifiche
 * raccontano il blocco stesso, l'esportazione deve poter girare. Le sessioni sono JWT (nessuna tabella) e `ApiToken.lastUsedAt` passa da
 * `platformDb`, fuori dalla guardia. Lista unica: la legge l'hook di `db.ts`.
 */
export const WRITE_EXEMPT_MODELS: ReadonlySet<string> = new Set(["AuditLog", "Notification", "ExportJob", "ImportJob"]);
