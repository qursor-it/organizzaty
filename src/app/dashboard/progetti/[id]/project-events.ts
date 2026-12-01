/**
 * Contratto fra le card della pagina progetto e i bottoni che le comandano da
 * fuori (azioni rapide, kebab dell'header).
 *
 * `CustomEvent` sul `window` per lo stesso motivo della scheda cliente (v.
 * `client-attachments-event.ts`): le card arrivano in streaming dentro il
 * proprio `<Suspense>`, e un context che le avvolgesse insieme ai bottoni
 * renderebbe client mezza pagina. Il dispatch va fatto dentro l'handler di
 * click, dove vale ancora l'attivazione utente (serve al file picker).
 *
 * Modulo a sé: le card importano i service lato server, e importarle da un
 * client component trascinerebbe Prisma nel bundle del browser.
 */

/** Apre il file picker della card Allegati. */
export const PROJECT_ATTACHMENTS_OPEN_PICKER = "project-attachments:open-picker";

/** Apre il dialog «Modifica dati» della card Dettagli. */
export const PROJECT_EDIT_OPEN = "project-details:edit";

/**
 * Campo titolo dell'aggiunta rapida nella card Task. La card non è in
 * streaming (arriva col resto della pagina), quindi basta l'id per
 * raggiungerlo e dargli il focus.
 */
export const PROJECT_TASK_ADD_INPUT_ID = "project-task-add-title";
