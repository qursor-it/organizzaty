"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RecoveryCodes } from "@/components/totp/recovery-codes";
import { regenerateRecoveryCodesAction, type RegenerateCodesState } from "@/modules/platform/platform.actions";

const initialState: RegenerateCodesState = {};

export function RegenerateForm() {
  const [state, regenerate, pending] = useActionState(regenerateRecoveryCodesAction, initialState);

  if (state.recoveryCodes) {
    return (
      <div className="space-y-3">
        <p className="text-sm">
          Questi sono i nuovi codici di recupero: ciascuno vale una volta sola e non si possono rivedere. I vecchi non
          valgono pi&ugrave;.
        </p>
        <RecoveryCodes codes={state.recoveryCodes} />
      </div>
    );
  }

  return (
    <form action={regenerate} className="space-y-3">
      <div className="max-w-xs space-y-2">
        <Label htmlFor="code">Codice dell&apos;app di autenticazione</Label>
        <Input id="code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" required />
      </div>
      {state.error ? (
        <p className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Verifica in corso…" : "Rigenera i codici di recupero"}
      </Button>
    </form>
  );
}
