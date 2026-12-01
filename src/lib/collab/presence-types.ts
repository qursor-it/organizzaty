// Colore utente: unica sorgente in src/lib/user-color.ts, così l'avatar
// della presenza e quello sulle card kanban sono lo stesso colore.
export { userColor, USER_COLOR_PALETTE } from "@/lib/user-color";

/**
 * Tipi condivisi per la presenza (chi sta guardando/modificando un documento
 * collaborativo). Framework-free: usati sia dal sidecar (Fase 1, che tiene lo
 * stato di presenza per stanza) sia dall'app (UI che la visualizza).
 */

/** Stato del cursore di un utente su un documento collaborativo. */
export type PresenceState = "viewing" | "editing";

/** Presenza di un singolo utente su un documento collaborativo. */
export interface ViewerPresence {
  userId: string;
  /** Nome visualizzato (snapshot al momento della connessione). */
  name: string;
  /** Colore assegnato all'utente, per cursori/avatar — vedi userColor. */
  color: string;
  state: PresenceState;
  /** Epoch ms di connessione, per ordinare/derivare "da quanto è connesso". */
  connectedAt: number;
}

/** Mappa docName → elenco di utenti attualmente connessi a quel documento. */
export type PresenceSnapshot = Record<string, ViewerPresence[]>;

/**
 * Palette di colori accessibili (contrasto sufficiente su sfondo chiaro e
 * scuro) per identificare gli utenti nei cursori collaborativi. 12 colori:
 * oltre questo numero due utenti diversi condividono colore, accettabile per
 * V1 (nessuna collisione visibile finché la stanza ha ≤12 partecipanti).
 */
