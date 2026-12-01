/**
 * Il consenso non ha input dal client: la scadenza la calcola il server (`grantedAt + 72 ore`),
 * l'azienda e l'autore vengono dalla sessione. Qui sta solo la durata, promessa fatta al cliente.
 */
export const SUPPORT_ACCESS_HOURS = 72;
export const SUPPORT_ACCESS_MS = SUPPORT_ACCESS_HOURS * 60 * 60 * 1000;
