/**
 * Una tab rimasta aperta durante un deploy parla con una build che non esiste
 * più: gli id delle server action cambiano a ogni build (il server risponde
 * "Server Action not found") e i chunk JS vecchi non si trovano. L'unica cura
 * è ricaricare la pagina, come suggerisce la documentazione di Next.
 */

import { toast } from "sonner";

const RELOAD_AT_KEY = "stale-deployment-reload-at";

/**
 * Finestra entro cui non si ricarica una seconda volta: se l'errore si ripete
 * subito dopo un reload, la causa non è il deploy e l'utente deve vederlo.
 */
const RELOAD_COOLDOWN_MS = 60_000;

function isStaleDeploymentError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === "UnrecognizedActionError" || error.name === "ChunkLoadError";
}

/**
 * Decide se ricaricare e, se sì, annota il reload in `sessionStorage`. Senza
 * storage non ricarica: senza memoria del reload precedente rischierebbe un
 * ciclo.
 */
export function shouldReloadForStaleDeployment(error: unknown): boolean {
  if (!isStaleDeploymentError(error)) return false;
  try {
    const lastReloadAt = Number(sessionStorage.getItem(RELOAD_AT_KEY) ?? 0);
    const now = Date.now();
    if (now - lastReloadAt < RELOAD_COOLDOWN_MS) return false;
    sessionStorage.setItem(RELOAD_AT_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

/** Ricarica la pagina se l'errore viene da un deploy. Ritorna true se ha ricaricato. */
export function reloadIfStaleDeployment(error: unknown): boolean {
  if (!shouldReloadForStaleDeployment(error)) return false;
  window.location.reload();
  return true;
}

/**
 * Per i punti che gestiscono da sé l'errore di una server action (form,
 * conferme, select di stato, autosave): se viene da un deploy mostra un avviso
 * persistente con "Ricarica" al posto del toast generico, che a ogni nuovo
 * tentativo si ripeterebbe senza spiegare nulla. Niente reload automatico:
 * butterebbe via quello che l'utente ha appena scritto. Ritorna true se
 * l'errore era da deploy (il chiamante salta il proprio toast).
 */
export function toastIfStaleDeployment(error: unknown): boolean {
  if (!isStaleDeploymentError(error)) return false;
  toast.error("È uscita una nuova versione dell'app", {
    id: "stale-deployment",
    description: "Ricarica la pagina per continuare: l'ultima modifica non è stata salvata.",
    duration: Infinity,
    action: { label: "Ricarica", onClick: () => window.location.reload() },
  });
  return true;
}
