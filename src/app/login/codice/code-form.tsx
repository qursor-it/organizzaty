"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { restartLoginAction, verifyCodeAction, type CodeState } from "./actions";

const initialState: CodeState = {};

export function CodeForm({ recovery }: { recovery: boolean }) {
  const [state, action, pending] = useActionState(verifyCodeAction, initialState);

  return (
    <div className="space-y-4">
      <form action={action} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="code">{recovery ? "Codice di recupero" : "Codice"}</Label>
          <Input
            id="code"
            name="code"
            type="text"
            inputMode={recovery ? "text" : "numeric"}
            autoComplete="one-time-code"
            autoFocus
            required
          />
        </div>
        {state.error ? (
          <div className="space-y-2">
            <p className="text-sm text-destructive" role="alert">
              {state.error}
            </p>
          </div>
        ) : null}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? "Verifica in corso…" : "Continua"}
        </Button>
      </form>
      {state.error ? (
        // Dopo un errore il biglietto e' consumato: si ricomincia dalla password.
        <form action={restartLoginAction}>
          <Button type="submit" variant="outline" className="w-full">
            Ricomincia dall&apos;accesso
          </Button>
        </form>
      ) : (
        <p className="text-center text-sm">
          <Link
            href={recovery ? "/login/codice" : "/login/codice?recupero=1"}
            className="text-muted-foreground hover:underline"
          >
            {recovery ? "Usa il codice dell'app" : "Usa un codice di recupero"}
          </Link>
        </p>
      )}
    </div>
  );
}
