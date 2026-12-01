"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { acceptInvitationAction, type AcceptInvitationState } from "./actions";

const initialState: AcceptInvitationState = {};

export type NoticeState = NonNullable<AcceptInvitationState["failure"]>;

const ASK_NEW = "Chiedi un nuovo invito a chi ti ha invitato.";

/**
 * Un messaggio per ogni esito. Un token sbagliato e uno scaduto dicono la stessa cosa: la pagina
 * non rivela se esiste un invito, ne' per quale azienda. "Azienda bloccata" e "posti finiti" sono
 * un solo messaggio: chi ha il link non deve sapere perche'.
 */
export function InvitationNotice({ state }: { state: NoticeState }) {
  if (state === "email_taken") {
    return (
      <div className="space-y-4 text-center">
        <p className="text-sm" role="alert">
          Questa email ha già un account: accedi con quello.
        </p>
        <Link href="/login" className="block text-sm text-primary hover:underline">
          Vai all&apos;accesso
        </Link>
      </div>
    );
  }
  if (state === "unavailable") {
    return (
      <p className="text-center text-sm" role="alert">
        L&apos;azienda non può ancora accettare nuovi utenti: contatta chi ti ha invitato.
      </p>
    );
  }
  if (state === "error") {
    return (
      <p className="text-center text-sm" role="alert">
        Non siamo riusciti a controllare l&apos;invito. Riprova tra poco; se succede ancora, contatta chi ti ha invitato.
      </p>
    );
  }
  const headline =
    state === "used"
      ? "Invito non valido o già usato."
      : state === "revoked"
        ? "Invito non valido: è stato annullato."
        : "Invito non valido o scaduto.";
  return (
    <div className="space-y-2 text-center">
      <p className="text-sm font-medium" role="alert">
        {headline}
      </p>
      <p className="text-sm text-muted-foreground">{ASK_NEW}</p>
    </div>
  );
}

export function AcceptInvitationForm({
  token,
  defaultName,
  email,
}: {
  token: string;
  defaultName: string;
  email: string;
}) {
  const [state, action, pending] = useActionState(acceptInvitationAction, initialState);
  if (state.failure) return <InvitationNotice state={state.failure} />;

  return (
    <div className="space-y-4">
      <form action={action} className="space-y-4">
        <input type="hidden" name="token" value={token} />
        <div className="space-y-2">
          <Label htmlFor="invite-account-email">Email</Label>
          <Input id="invite-account-email" value={email} readOnly autoComplete="username" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="name">Nome</Label>
          <Input id="name" name="name" defaultValue={defaultName} autoComplete="name" maxLength={100} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="confirm">Conferma la password</Label>
          <Input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={8} required />
        </div>
        {state.error ? (
          <p className="text-sm text-destructive" role="alert">
            {state.error}
          </p>
        ) : null}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? "Creazione…" : "Crea l'account"}
        </Button>
      </form>
    </div>
  );
}
