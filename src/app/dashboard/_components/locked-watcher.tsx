"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";

import { LOCKED_PAGE_PATH } from "@/lib/action-result";
import { useHostedFeature } from "@/components/hosted-features";

import { isOrganizationLockedAction } from "../locked-status";

/** Come la cache dello stato dell'azienda (ENTITLEMENTS_TTL_MS): chiedere piu' spesso non serve. */
const MIN_INTERVAL_MS = 15_000;

/**
 * Nella navigazione lato client il layout della dashboard non si riesegue, quindi il suo
 * `redirect` alla pagina di blocco non scatta: se la prova scade o l'azienda viene sospesa mentre
 * la dashboard e' aperta, l'utente continuerebbe a muoversi fra pagine di sola lettura (o a vedere
 * un errore generico, perche' in produzione il messaggio dell'errore viene tolto) fino a un
 * ricaricamento. A ogni cambio di percorso, al massimo ogni 15 secondi, si chiede al server lo
 * stato e, se l'azienda non e' scrivibile, si porta alla pagina di blocco.
 */
export function LockedWatcher() {
  const router = useRouter();
  const pathname = usePathname();
  const planLimits = useHostedFeature("planLimits");
  // Il caricamento completo ha gia' passato il controllo del layout.
  const lastCheckAt = useRef(Date.now());

  useEffect(() => {
    // Senza la funzione planLimits non ci sono fasce ne' blocco: nessuna domanda al server.
    if (!planLimits) return;
    const now = Date.now();
    if (now - lastCheckAt.current < MIN_INTERVAL_MS) return;
    lastCheckAt.current = now;
    let cancelled = false;
    isOrganizationLockedAction()
      .then((locked) => {
        if (locked && !cancelled) router.replace(LOCKED_PAGE_PATH);
      })
      .catch(() => {
        // Lo stato non si legge: nessun effetto, il prossimo caricamento lo rifara'.
      });
    return () => {
      cancelled = true;
    };
  }, [pathname, router, planLimits]);

  return null;
}
