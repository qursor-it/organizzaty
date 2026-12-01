"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { performSetupAction, type SetupFormState } from "./actions";

const initialState: SetupFormState = {};

function FieldError({ message }: { message?: string }) {
  return message ? (
    <p className="text-xs text-destructive" role="alert">
      {message}
    </p>
  ) : null;
}

export function SetupForm({ tokenRequired = false, initialToken = "" }: { tokenRequired?: boolean; initialToken?: string } = {}) {
  const [state, action, pending] = useActionState(performSetupAction, initialState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={action} className="space-y-4">
      {tokenRequired ? (
        <div className="space-y-2">
          <Label htmlFor="token">Codice di configurazione</Label>
          <Input id="token" name="token" type="password" autoComplete="off" defaultValue={initialToken} required />
          <p className="text-xs text-muted-foreground">È il valore di HUB_SETUP_TOKEN nel file .env del server.</p>
          <FieldError message={errors.token} />
        </div>
      ) : null}
      <div className="space-y-2">
        <Label htmlFor="organizationName">Nome dell&apos;azienda</Label>
        <Input id="organizationName" name="organizationName" autoComplete="organization" maxLength={120} defaultValue={state.values?.organizationName} required />
        <FieldError message={errors.organizationName} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="name">Il tuo nome</Label>
        <Input id="name" name="name" autoComplete="name" maxLength={100} defaultValue={state.values?.name} required />
        <FieldError message={errors.name} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" defaultValue={state.values?.email} required />
        <FieldError message={errors.email} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
        <p className="text-xs text-muted-foreground">Minimo 8 caratteri.</p>
        <FieldError message={errors.password} />
      </div>
      {state.error ? (
        <p className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Configurazione in corso…" : "Completa la configurazione"}
      </Button>
    </form>
  );
}
