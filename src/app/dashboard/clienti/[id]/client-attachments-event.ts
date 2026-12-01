/**
 * Contratto fra la card «Allegati» del rail e i bottoni che la comandano da
 * fuori (l'azione rapida «Carica allegato» sopra i KPI).
 *
 * Un `CustomEvent` sul `window` invece di un ref condiviso o di un context:
 * la card è un server component che stream in un `<Suspense>` proprio, quindi
 * al momento del render delle azioni rapide potrebbe non essere ancora
 * montata — e un context che avvolgesse entrambe renderebbe client metà
 * pagina. Chi vuole aprire il file picker fa:
 *
 * ```ts
 * window.dispatchEvent(new CustomEvent(CLIENT_ATTACHMENTS_OPEN_PICKER));
 * ```
 *
 * dentro un handler di click, così l'attivazione utente è ancora valida
 * quando l'input file riceve il `.click()`.
 *
 * Sta in un modulo suo (e non nella card) perché la card importa i service
 * lato server: importarla da un client component trascinerebbe Prisma nel
 * bundle del browser.
 */
export const CLIENT_ATTACHMENTS_OPEN_PICKER = "client-attachments:open-picker";
