/**
 * Quanto può restare nascosta una tab prima di chiudere la connessione: un
 * cambio tab veloce non deve costare una riconnessione (auth + baseline).
 */
const HIDDEN_GRACE_MS = 10_000;

/**
 * Tiene aperta una connessione long-lived (EventSource) solo mentre la tab è
 * visibile.
 *
 * Senza HTTP/2 il browser concede 6 connessioni per host a tutto il profilo:
 * ogni stream SSE lasciato aperto in una tab in background ne occupa una, e
 * con qualche tab aperta navigazione e server action restano in coda ("app
 * bloccata finché non ricarico"). Chi usa questo helper deve riallinearsi alla
 * riapertura: la baseline della nuova connessione va confrontata con l'ultima
 * revisione vista, non trattata come un inizio da zero.
 *
 * `open` e `close` devono essere idempotenti. Ritorna il cleanup, che chiude e
 * smette di ascoltare la visibilità.
 */
export function keepOpenWhileVisible(open: () => void, close: () => void): () => void {
  let hideTimer: ReturnType<typeof setTimeout> | undefined;

  const clearHideTimer = () => {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = undefined;
  };

  const onVisibilityChange = () => {
    clearHideTimer();
    if (document.visibilityState === "hidden") {
      hideTimer = setTimeout(() => {
        hideTimer = undefined;
        close();
      }, HIDDEN_GRACE_MS);
    } else {
      open();
    }
  };

  if (document.visibilityState !== "hidden") open();
  document.addEventListener("visibilitychange", onVisibilityChange);

  return () => {
    document.removeEventListener("visibilitychange", onVisibilityChange);
    clearHideTimer();
    close();
  };
}
