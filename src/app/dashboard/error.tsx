"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { LOCKED_PAGE_PATH } from "@/lib/action-result";
import { useHostedFeature } from "@/components/hosted-features";
import { ErrorFallback } from "@/components/errors/error-fallback";
import { isOrganizationLockedError } from "@/lib/locked-error";
import { SUPPORT_READ_ONLY_MESSAGE } from "@/modules/support/support.constants";
import { isOrganizationLockedAction } from "./locked-status";

/**
 * Boundary delle pagine del dashboard: la sidebar resta al suo posto, quindi
 * dopo un errore si può ancora navigare altrove senza ricaricare. Se l'errore e' quello
 * dell'azienda bloccata (la scadenza e' scattata mentre la pagina era aperta) porta alla
 * pagina di blocco invece di mostrare "Qualcosa non ha funzionato". In produzione l'errore di
 * un server component arriva senza nome ne' messaggio: davanti a qualunque errore non
 * riconosciuto si chiede una volta al server se l'azienda e' bloccata.
 */
export default function DashboardError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
  const planLimits = useHostedFeature("planLimits");
  const locked = isOrganizationLockedError(props.error);
  // In supporto una server action rifiutata dal middleware arriva qui con il suo testo: lo mostra
  // ErrorFallback (per ogni segmento), qui basta non chiedere al server se l'azienda e' bloccata.
  const readOnly = props.error.message === SUPPORT_READ_ONLY_MESSAGE;
  useEffect(() => {
    if (readOnly) return;
    if (locked) {
      router.replace(LOCKED_PAGE_PATH);
      return;
    }
    // Il desktop non ha fasce ne' blocco: nessuna domanda al server.
    if (!planLimits) return;
    let cancelled = false;
    isOrganizationLockedAction()
      .then((isLocked) => {
        if (isLocked && !cancelled) router.replace(LOCKED_PAGE_PATH);
      })
      .catch(() => {
        // Lo stato non si legge: resta il fallback generico con "Riprova" e "Ricarica".
      });
    return () => {
      cancelled = true;
    };
  }, [locked, readOnly, router, props.error, planLimits]);
  if (locked) return <p role="status" className="p-6 text-sm text-muted-foreground">Ti porto alla pagina di blocco...</p>;
  return <ErrorFallback {...props} />;
}
