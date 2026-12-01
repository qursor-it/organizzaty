"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { confirmEnrollmentAction, finishEnrollmentAction, type EnrollState } from "./actions";

const initialState: EnrollState = {};

export function EnrollForm({ secret, qrSvg, enrolled = false }: { secret: string; qrSvg: string; enrolled?: boolean }) {
  const [state, confirm, confirming] = useActionState(confirmEnrollmentAction, initialState);
  const [finishState, finish, finishing] = useActionState(finishEnrollmentAction, initialState);

  if (state.recoveryCodes) {
    return (
      <form action={finish} className="space-y-4">
        <p className="text-sm">
          Salva questi codici di recupero in un posto sicuro: ciascuno vale una volta sola e non si possono rivedere.
        </p>
        <ul className="grid grid-cols-2 gap-2 rounded-md border bg-muted/30 p-3 font-mono text-sm" aria-label="Codici di recupero">
          {state.recoveryCodes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        {finishState.error ? (
          <p className="text-sm text-destructive" role="alert">
            {finishState.error}
          </p>
        ) : null}
        <Button type="submit" className="w-full" disabled={finishing}>
          {finishing ? "Accesso in corso…" : "Li ho salvati"}
        </Button>
      </form>
    );
  }

  if (enrolled) {
    // Attivazione gia' confermata e codici non piu' visibili (pagina ricaricata): si riparte dall'accesso.
    return <p className="text-sm">Il secondo fattore è già attivo. Ricomincia dall&apos;accesso.</p>;
  }

  return (
    <form action={confirm} className="space-y-4">
      <p className="text-sm">Inquadra il QR con la tua app di autenticazione, poi scrivi il primo codice.</p>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`data:image/svg+xml;utf8,${encodeURIComponent(qrSvg)}`}
        alt="QR code per l'app di autenticazione"
        className="mx-auto h-44 w-44 rounded-md bg-white p-2"
      />
      <p className="text-center text-xs text-muted-foreground">
        Oppure scrivi a mano questo segreto: <span className="break-all font-mono">{secret}</span>
      </p>
      <div className="space-y-2">
        <Label htmlFor="code">Codice</Label>
        <Input id="code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" required />
      </div>
      {state.error ? (
        <p className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" className="w-full" disabled={confirming}>
        {confirming ? "Verifica in corso…" : "Conferma"}
      </Button>
    </form>
  );
}
