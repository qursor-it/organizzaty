"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Ordi } from "@/components/ordi";
import { reloadIfStaleDeployment } from "@/lib/stale-deployment";
import { SUPPORT_READ_ONLY_MESSAGE } from "@/modules/support/support.constants";

/**
 * Resa comune degli error boundary (`app/error.tsx`, `app/dashboard/error.tsx`).
 *
 * Senza boundary un errore nel render o in una transition (tipico: una server
 * action che fallisce dopo un deploy) portava alla pagina "Application error"
 * di Next, da cui si usciva solo ricaricando a mano. Qui: se l'errore viene da
 * un deploy si ricarica da soli, altrimenti si offrono "Riprova" (rimonta il
 * segmento) e il ricaricamento completo. In una sessione di supporto una server action rifiutata
 * dal middleware arriva con il suo testo (Next lo accetta da una risposta text/plain): lo si
 * mostra al posto del messaggio generico, per ogni segmento (dashboard, piattaforma, ...).
 */
export function ErrorFallback({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const readOnly = error.message === SUPPORT_READ_ONLY_MESSAGE;
  useEffect(() => {
    if (readOnly) return; // un rifiuto atteso, non un guasto
    console.error(error);
    reloadIfStaleDeployment(error);
  }, [error, readOnly]);

  if (readOnly) {
    return (
      <div role="alert" className="flex min-h-[50vh] flex-col items-center justify-center gap-4 p-6 text-center">
        <Ordi mood="attento" />
        <p className="text-base font-medium">{SUPPORT_READ_ONLY_MESSAGE}</p>
        <p className="text-sm text-muted-foreground">L&apos;azione non è stata eseguita. Puoi guardare i dati, non modificarli.</p>
        <Button type="button" onClick={() => reset()}>
          Torna alla pagina
        </Button>
      </div>
    );
  }

  return (
    <div role="alert" className="flex min-h-[50vh] flex-col items-center justify-center gap-4 p-6 text-center">
      <Ordi mood="dispiaciuto" />
      <div className="space-y-1">
        <p className="text-base font-medium">Qualcosa non ha funzionato</p>
        <p className="text-sm text-muted-foreground">
          Riprova. Se il problema resta, ricarica la pagina: le modifiche già salvate non si perdono.
        </p>
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="outline" onClick={() => reset()}>
          Riprova
        </Button>
        <Button type="button" onClick={() => window.location.reload()}>
          Ricarica la pagina
        </Button>
      </div>
    </div>
  );
}
