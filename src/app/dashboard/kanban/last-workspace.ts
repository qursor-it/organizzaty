/**
 * Ultimo workspace aperto, ricordato in un cookie (uno per board).
 *
 * Cookie e non localStorage perché deve leggerlo il **server**: così la prima
 * risposta è già quella della board giusta. Con localStorage la pagina rendeva
 * il primo workspace e solo dopo il mount il client navigava una seconda volta
 * — ed era quel secondo giro a farsi sentire come attesa all'apertura.
 *
 * Modulo volutamente senza dipendenze: lo importano sia il caricamento dati
 * lato server sia la barra dei workspace, che è un componente client.
 */
export function lastWorkspaceCookie(personal: boolean): string {
  return personal ? "kanban_last_personal" : "kanban_last_board";
}

/** Un anno: quale board si guarda non è un dato di sessione. */
export const LAST_WORKSPACE_MAX_AGE = 60 * 60 * 24 * 365;
