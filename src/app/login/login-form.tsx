"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SECOND_STEP_ERROR } from "./login-errors";
import { loginAction, type LoginState } from "./actions";

const initialState: LoginState = {};

export function LoginForm({
  passwordChanged = false,
  accountCreated = false,
  leftOrganization = false,
  accountKept = false,
  totpDisabled = false,
  oauthError,
  signupOpen = false,
}: {
  passwordChanged?: boolean;
  /** Arriva dalla pagina di un invito, appena accettato. */
  accountCreated?: boolean;
  /** Arriva dall'uscita dall'azienda (`?uscito=1`). */
  leftOrganization?: boolean;
  /** Uscito da un'azienda ma con altre aziende: l'account resta (`?uscito=2`). */
  accountKept?: boolean;
  /** Arriva da `signOut` dopo la disattivazione del codice a due passaggi dal Profilo. */
  totpDisabled?: boolean;
  /** Il parametro `error` con cui NextAuth rimanda qui dopo un accesso rifiutato. */
  oauthError?: string | undefined;
  /** La registrazione aperta e' accesa: mostra il link per creare un account. */
  signupOpen?: boolean;
}) {
  const [state, action, pending] = useActionState(loginAction, initialState);

  return (
    <div className="space-y-4">
      {passwordChanged ? (
        <p className="text-center text-sm" role="status">
          Password aggiornata, accedi di nuovo.
        </p>
      ) : null}
      {totpDisabled ? (
        <p className="text-center text-sm" role="status">
          Codice a due passaggi disattivato. Entra con la password.
        </p>
      ) : null}
      {oauthError ? (
        <p className="text-center text-sm text-destructive" role="alert">
          {oauthError === SECOND_STEP_ERROR
            ? "Codice non valido o troppi tentativi. Ricomincia dall'accesso."
            : "Accesso non riuscito. Controlla email e password."}
        </p>
      ) : null}
      {leftOrganization ? (
        <p className="text-center text-sm" role="status">
          {accountKept
            ? "Hai lasciato l'azienda: il tuo account resta per le altre aziende."
            : "Hai lasciato l'azienda: il tuo account è stato cancellato."}
        </p>
      ) : null}
      {accountCreated ? (
        <p className="text-center text-sm" role="status">
          Account creato, accedi.
        </p>
      ) : null}
      <form action={action} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </div>
        <div className="text-right">
          <Link href="/password-dimenticata" className="text-sm text-muted-foreground hover:underline">
            Password dimenticata?
          </Link>
        </div>
        {state.error ? (
          <p className="text-sm text-destructive" role="alert">
            {state.error}
          </p>
        ) : null}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? "Accesso in corso…" : "Accedi"}
        </Button>
      </form>

      {signupOpen ? (
        <p className="text-center text-sm text-muted-foreground">
          Non hai un account?{" "}
          {/* <a> e non <Link>: la CSP del CAPTCHA vale solo per il documento di /registrati, serve un caricamento
              completo (src/lib/registration-links.test.ts). Vale per ogni collegamento verso /registrati. */}
          <a href="/registrati" className="text-primary hover:underline">
            Crea un account
          </a>
        </p>
      ) : null}
    </div>
  );
}
