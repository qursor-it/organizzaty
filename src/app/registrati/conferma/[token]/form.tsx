"use client";

import Link from "next/link";
import { useActionState } from "react";
import { logoutAction } from "@/app/dashboard/_components/logout-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  confirmRegistrationAction,
  resendRegistrationAction,
  type ConfirmRegistrationState,
  type ResendRegistrationState,
} from "./actions";

const initialConfirm: ConfirmRegistrationState = {};
const initialResend: ResendRegistrationState = {};

export type NoticeState = NonNullable<ConfirmRegistrationState["failure"]> | "logged_in";

function ExpiredNotice({ token }: { token: string }) {
  const [state, action, pending] = useActionState(resendRegistrationAction, initialResend);
  if (state.resent) {
    return (
      <p className="text-center text-sm" role="status">
        Se la richiesta è valida, ti abbiamo mandato un nuovo link. Controlla la posta.
      </p>
    );
  }
  return (
    <form action={action} className="space-y-4 text-center">
      <input type="hidden" name="token" value={token} />
      <p className="text-sm font-medium" role="alert">
        Il link è scaduto.
      </p>
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Invio…" : "Ricevi un nuovo link"}
      </Button>
    </form>
  );
}

/**
 * Un messaggio per ogni esito. Un link sconosciuto e uno gia' usato dicono la stessa cosa: la pagina non rivela
 * se esiste una registrazione per quel link.
 */
export function ConfirmNotice({ state, token }: { state: NoticeState; token: string }) {
  if (state === "expired") return <ExpiredNotice token={token} />;
  if (state === "closed") {
    return (
      <p className="text-center text-sm" role="alert">
        Le registrazioni sono sospese, riprova più tardi.
      </p>
    );
  }
  if (state === "cap") {
    return (
      <p className="text-center text-sm" role="alert">
        Oggi abbiamo raggiunto il numero massimo di nuove aziende, riprova domani con lo stesso link.
      </p>
    );
  }
  if (state === "email_taken") {
    return (
      <div className="space-y-4 text-center">
        <p className="text-sm" role="alert">
          Questo indirizzo ha già un account: accedi con quello. Se non ricordi la password, puoi recuperarla.
        </p>
        <Link href="/login" className="block text-sm text-primary hover:underline">
          Vai all&apos;accesso
        </Link>
        <Link href="/password-dimenticata" className="block text-sm text-primary hover:underline">
          Recupera la password
        </Link>
      </div>
    );
  }
  if (state === "logged_in") {
    return (
      <div className="space-y-4 text-center">
        <p className="text-sm" role="alert">
          Hai già eseguito l&apos;accesso con un account. Esci da quello, poi riapri questo link.
        </p>
        <form action={logoutAction}>
          <Button type="submit" className="w-full">
            Esci
          </Button>
        </form>
        <Link href="/dashboard" className="block text-sm text-primary hover:underline">
          Vai alla dashboard
        </Link>
      </div>
    );
  }
  if (state === "error") {
    return (
      <p className="text-center text-sm" role="alert">
        Non siamo riusciti a completare la registrazione. Riprova tra poco.
      </p>
    );
  }
  return (
    <div className="space-y-4 text-center">
      <p className="text-sm" role="alert">
        Il link non è valido o è già stato usato.
      </p>
      <Link href="/login" className="block text-sm text-primary hover:underline">
        Vai all&apos;accesso
      </Link>
    </div>
  );
}

export function ConfirmRegistrationForm({
  token,
  name,
  email,
  organizationName,
}: {
  token: string;
  name: string;
  email: string;
  organizationName: string;
}) {
  const [state, action, pending] = useActionState(confirmRegistrationAction, initialConfirm);

  if (state.failure) return <ConfirmNotice state={state.failure} token={token} />;

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <dl className="space-y-1 rounded-md border bg-muted/30 p-3 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Nome</dt>
          <dd className="font-medium">{name}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Email</dt>
          <dd className="break-all font-medium">{email}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Azienda</dt>
          <dd className="font-medium">{organizationName}</dd>
        </div>
      </dl>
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
  );
}
