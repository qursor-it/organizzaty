"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { registerPendingSave } from "@/lib/pending-saves";
import { toastIfStaleDeployment } from "@/lib/stale-deployment";

export type AutoSaveStatus = "idle" | "saving" | "saved" | "error";

/** Esito di un salvataggio: l'hook gestisce lo stato, il chiamante il "cosa". */
export interface AutoSaveOutcome {
  ok: boolean;
  error?: string;
}

export interface AutoSave<Patch> {
  status: AutoSaveStatus;
  error: string;
  /**
   * Salva subito. Da usare per tutto ciò che non si scrive — select, checkbox,
   * combobox, date, breadcrumb: sono scelte discrete, aspettare un debounce
   * significa solo rischiare di perderle chiudendo la pagina.
   *
   * `patch` è il valore appena scelto. Serve perché `saveNow` viene chiamata
   * dentro l'handler, quando lo stato React del componente non è ancora
   * aggiornato: senza, il salvataggio immediato spedirebbe il valore
   * *precedente*. Col debounce il problema non esisteva — il re-render era
   * già avvenuto da un pezzo.
   */
  saveNow: (patch?: Patch) => void;
  /**
   * Salva dopo la pausa di digitazione. Solo per i campi di testo, dove
   * salvare a ogni tasto sarebbe una richiesta per carattere.
   */
  saveSoon: () => void;
  /** Annulla un salvataggio in attesa e riporta l'indicatore a riposo. */
  reset: () => void;
  /**
   * Salva adesso e restituisce l'esito, per chi deve sapere che il database è
   * allineato prima di proseguire (es. "Genera versione"). Aspetta il
   * salvataggio già in volo invece di scavalcarlo: partire in parallelo col
   * token di concorrenza vecchio finiva in un falso conflitto.
   */
  flush: () => Promise<AutoSaveOutcome>;
}

const SAVED_BADGE_MS = 2500;

/**
 * Autosalvataggio condiviso da tutti i form "senza pulsante Salva" (modal
 * task, dettaglio task, note).
 *
 * Due garanzie che i singoli componenti non avevano:
 *
 * 1. **Un salvataggio alla volta.** Se ne parte uno mentre un altro è in
 *    volo, il secondo viene accodato e rieseguito dopo — non lanciato in
 *    parallelo. Con i salvataggi immediati le richieste ravvicinate sono la
 *    norma, e in concorrenza si pesterebbero i piedi (nel dettaglio task il
 *    secondo fallirebbe col token di concorrenza ottimistica ormai vecchio).
 *    Poiché ogni salvataggio invia lo stato corrente *completo*, accodarne
 *    uno solo basta: gli invii intermedi sarebbero comunque sovrascritti.
 *
 * 2. **Il salvataggio immediato flussa quello in attesa.** Cambiare una
 *    select mentre si stava scrivendo il titolo salva entrambe le cose.
 */
export function useAutoSave<Patch = void>(
  save: (patch?: Patch) => Promise<AutoSaveOutcome>,
  { delayMs = 1000 }: { delayMs?: number } = {},
): AutoSave<Patch> {
  const [status, setStatus] = useState<AutoSaveStatus>("idle");
  const [error, setError] = useState("");

  const saveRef = useRef(save);
  saveRef.current = save;

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runningRef = useRef(false);
  const queuedRef = useRef(false);
  const inflightRef = useRef<Promise<AutoSaveOutcome> | null>(null);
  const mountedRef = useRef(true);

  // Il setup rimette il ref a true: con lo StrictMode di sviluppo (mount →
  // cleanup simulato → re-mount sullo stesso fiber) un cleanup-only lo
  // lascerebbe a false per sempre e l'esito non si vedrebbe mai in dev.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  // "Salvato ✓" torna a riposo da solo.
  useEffect(() => {
    if (status !== "saved") return;
    const t = setTimeout(() => setStatus("idle"), SAVED_BADGE_MS);
    return () => clearTimeout(t);
  }, [status]);

  const run = useCallback((patch?: Patch): Promise<AutoSaveOutcome | null> => {
    if (runningRef.current) {
      // Il patch non va riportato nella riesecuzione: quando toccherà a lei il
      // re-render sarà avvenuto e lo stato del componente lo conterrà già.
      queuedRef.current = true;
      return Promise.resolve(null);
    }
    runningRef.current = true;
    setStatus("saving");
    const attempt = (async (): Promise<AutoSaveOutcome> => {
      try {
        const outcome = await saveRef.current(patch);
        if (mountedRef.current) {
          setStatus(outcome.ok ? "saved" : "error");
          if (!outcome.ok) setError(outcome.error ?? "Errore di salvataggio");
        }
        return outcome;
      } catch (err) {
        toastIfStaleDeployment(err);
        if (mountedRef.current) {
          setStatus("error");
          setError("Errore di salvataggio");
        }
        return { ok: false, error: "Errore di salvataggio" };
      } finally {
        runningRef.current = false;
        inflightRef.current = null;
      }
    })();
    inflightRef.current = attempt;
    void attempt.then(() => {
      if (queuedRef.current && mountedRef.current) {
        queuedRef.current = false;
        void run();
      }
    });
    return attempt;
  }, []);

  const clearPending = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const saveNow = useCallback(
    (patch?: Patch) => {
      clearPending();
      void run(patch);
    },
    [clearPending, run],
  );

  const saveSoon = useCallback(() => {
    clearPending();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void run();
    }, delayMs);
  }, [clearPending, delayMs, run]);

  const reset = useCallback(() => {
    clearPending();
    queuedRef.current = false;
    setStatus("idle");
    setError("");
  }, [clearPending]);

  const flush = useCallback(async (): Promise<AutoSaveOutcome> => {
    clearPending();
    // Il salvataggio di questo flush invia lo stato completo: uno accodato
    // sarebbe un doppione.
    queuedRef.current = false;
    while (inflightRef.current) await inflightRef.current;
    return (await run()) ?? { ok: false, error: "Errore di salvataggio" };
  }, [clearPending, run]);

  // Chiudendo l'app (src/lib/pending-saves.ts): il salvataggio in attesa della
  // pausa parte subito, quello in volo si aspetta. Senza niente in sospeso,
  // niente richieste.
  useEffect(
    () =>
      registerPendingSave(async () => {
        if (timerRef.current || queuedRef.current) await flush();
        else if (inflightRef.current) await inflightRef.current;
      }),
    [flush],
  );

  return { status, error, saveNow, saveSoon, reset, flush };
}
