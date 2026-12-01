import { useCallback, useState } from "react";

/**
 * Come `useTransition`, ma per le operazioni lunghe (upload, sync IMAP,
 * generazione PDF): `[pending, run]`, dove `run` avvia un task async e
 * `pending` resta vero finché non finiscono tutti quelli avviati.
 *
 * Perché non `startTransition(async () => ...)`: in React 19, finché
 * un'azione async in transition è pendente, TUTTE le transition avviate dopo
 * nella tab (Link, `router.push`, filtri) finiscono nello stesso gruppo e non
 * vanno a video finché l'azione non termina. Un upload da 40 MB bloccava la
 * navigazione per tutta la sua durata, e una richiesta rimasta appesa la
 * bloccava fino al refresh. Le server action chiamate da qui passano comunque
 * dalla coda del router, dove una navigazione ha la precedenza.
 *
 * Il task gestisce da sé i propri errori (toast): qui si garantisce solo che
 * `pending` torni falso anche quando fallisce.
 */
export function useLongTask(): [boolean, (task: () => Promise<void>) => void] {
  const [running, setRunning] = useState(0);

  const run = useCallback((task: () => Promise<void>) => {
    setRunning((n) => n + 1);
    void task()
      // Paracadute: i task gestiscono i propri errori, ma una rejection
      // sfuggita non deve restare non gestita.
      .catch((error: unknown) => console.error(error))
      .finally(() => setRunning((n) => n - 1));
  }, []);

  return [running > 0, run];
}
