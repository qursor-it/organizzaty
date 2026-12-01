/**
 * Bozza di una nota lasciata con una modifica non ancora salvata, per la
 * ricarica della pagina (F5).
 *
 * La `fetch` `keepalive` di `pagehide` da sola non basta: il browser scarica
 * la pagina vecchia solo quando la nuova ha già risposto, quindi la pagina
 * ricaricata arriva col contenuto di prima, e il salvataggio successivo lo
 * riscriverebbe sopra la modifica. La bozza sta in `sessionStorage` (la stessa
 * scheda, scritta in modo sincrono): la pagina riaperta riparte da lì e la
 * salva. Vale un minuto: più vecchia, il server può avere di meglio.
 */

const MAX_AGE_MS = 60_000;

export interface NoteDraft {
  title: string;
  /** Solo se il contenuto lo salva la pagina (ripiego senza collab). */
  content?: string;
}

const key = (noteId: string) => `note-draft:${noteId}`;

export function keepNoteDraft(noteId: string, draft: NoteDraft): void {
  try {
    sessionStorage.setItem(key(noteId), JSON.stringify({ ...draft, at: Date.now() }));
  } catch {
    // sessionStorage non disponibile: resta la fetch keepalive.
  }
}

export function readNoteDraft(noteId: string): NoteDraft | null {
  try {
    const raw = sessionStorage.getItem(key(noteId));
    if (!raw) return null;
    const { at, ...draft } = JSON.parse(raw) as NoteDraft & { at: number };
    return Date.now() - at <= MAX_AGE_MS ? draft : null;
  } catch {
    return null;
  }
}

export function clearNoteDraft(noteId: string): void {
  try {
    sessionStorage.removeItem(key(noteId));
  } catch {
    // niente da togliere.
  }
}
