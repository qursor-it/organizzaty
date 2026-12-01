"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { TurnstileWidget } from "./turnstile-widget";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { requestRegistrationAction, type RegistrationFormState } from "./actions";

const initialState: RegistrationFormState = {};

export function RegistrationForm({
  termsUrl,
  privacyUrl,
  captchaSiteKey = null,
  contactEmail = null,
}: {
  termsUrl: string;
  privacyUrl: string;
  /** La chiave pubblica del widget; `null` = CAPTCHA spento, nessun widget e nessuno script. */
  captchaSiteKey?: string | null;
  /** HUB_CONTACT_EMAIL, letto lato server: qui non c'e' l'env. */
  contactEmail?: string | null;
}) {
  const [state, action, pending] = useActionState(requestRegistrationAction, initialState);
  // Con il CAPTCHA acceso l'invio resta disattivato finche' il widget non ha dato un token.
  const [hasToken, setHasToken] = useState(false);

  if (state.sent) {
    return (
      <div className="space-y-4">
        <p className="text-sm" role="status">
          Ti abbiamo scritto per confermare l&apos;indirizzo. Apri il link nell&apos;email (vale 24 ore) e scegli la password. Se non
          arriva, controlla la posta indesiderata.
        </p>
        <Link href="/login" className="block text-center text-sm text-primary hover:underline">
          Torna all&apos;accesso
        </Link>
      </div>
    );
  }

  if (state.closed) {
    return (
      <div className="space-y-2 text-sm" role="status">
        <p>Le registrazioni non sono ancora aperte.</p>
        <p className="text-muted-foreground">
          {contactEmail ? (
            <>
              Per saperne di più scrivi a{" "}
              <a href={`mailto:${contactEmail}`} className="text-primary hover:underline">
                {contactEmail}
              </a>
              .
            </>
          ) : (
            "Per saperne di più rivolgiti a chi gestisce questa installazione."
          )}
        </p>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="name">Il tuo nome</Label>
        <Input id="name" name="name" autoComplete="name" maxLength={100} defaultValue={state.values?.name} required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" defaultValue={state.values?.email} required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="organizationName">Nome dell&apos;azienda</Label>
        <Input id="organizationName" name="organizationName" autoComplete="organization" maxLength={120} defaultValue={state.values?.organizationName} required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="invoicingMode">Fatturo come</Label>
        <NativeSelect key={state.values?.invoicingMode} id="invoicingMode" name="invoicingMode" defaultValue={state.values?.invoicingMode === "azienda" ? "azienda" : "professionista"}>
          <option value="professionista">Un professionista</option>
          <option value="azienda">Un&apos;azienda</option>
        </NativeSelect>
        <p className="text-xs text-muted-foreground">Se lavori da solo, scegli professionista.</p>
      </div>
      <div className="flex items-start gap-2">
        <input id="acceptTerms" name="acceptTerms" type="checkbox" required className="mt-1 size-4" />
        <Label htmlFor="acceptTerms" className="text-sm font-normal leading-snug">
          Ho letto e accetto i{" "}
          <a href={termsUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
            termini di servizio
          </a>{" "}
          e l&apos;
          <a href={privacyUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
            informativa privacy
          </a>
          .
        </Label>
      </div>
      <p className="text-xs text-muted-foreground">
        Ti scriviamo per confermare l&apos;indirizzo: la password la scegli dopo, aprendo il link nell&apos;email.
      </p>
      {captchaSiteKey ? <TurnstileWidget siteKey={captchaSiteKey} resetSignal={state} onTokenChange={setHasToken} /> : null}
      {state.error ? (
        <p className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" className="w-full" disabled={pending || (captchaSiteKey !== null && !hasToken)}>
        {pending ? "Invio in corso…" : "Crea l'account"}
      </Button>
      <Link href="/login" className="block text-center text-sm text-muted-foreground hover:underline">
        Hai già un account? Accedi
      </Link>
    </form>
  );
}
