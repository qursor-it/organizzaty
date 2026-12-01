"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { confirmAccountErasureAction, type ConfirmErasureState } from "./actions";

const initialState: ConfirmErasureState = {};

export function InvalidErasureLink({ expired = false }: { expired?: boolean }) {
  return (
    <div className="space-y-4 text-center">
      <p className="text-sm" role="alert">
        {expired ? "Il link è scaduto." : "Il link non è valido o è già stato usato."}
      </p>
      <Link href="/cancella-account" className="block text-sm text-primary hover:underline">
        Richiedi un nuovo link
      </Link>
    </div>
  );
}

export function ConfirmErasureForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(confirmAccountErasureAction, initialState);

  if (state.done) {
    return (
      <div className="space-y-4 text-center">
        <p className="text-sm" role="status">
          Il tuo account è stato cancellato.
        </p>
        <Link href="/login" className="block text-sm text-primary hover:underline">
          Vai all&apos;accesso
        </Link>
      </div>
    );
  }
  if (state.invalid) return <InvalidErasureLink expired={state.expired} />;

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <p className="text-sm">
        Cancelleremo il tuo account e i tuoi dati personali. Non si può annullare. Se il tuo account ha una password, inseriscila
        per confermare; altrimenti lascia il campo vuoto, basta il link.
      </p>
      <div className="space-y-2">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" autoComplete="current-password" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="code">Codice a due passaggi</Label>
        <Input id="code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" />
        <p className="text-xs text-muted-foreground">Solo se hai attivato il secondo passaggio.</p>
      </div>
      {state.error ? (
        <p className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" variant="destructive" className="w-full" disabled={pending}>
        {pending ? "Cancellazione…" : "Cancella il mio account"}
      </Button>
    </form>
  );
}
