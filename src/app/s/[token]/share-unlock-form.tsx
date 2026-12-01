"use client";

import { Lock } from "lucide-react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { unlockShareAction, type ShareUnlockState } from "./actions";

const EMPTY: ShareUnlockState = {};

/**
 * Sblocco del link con la password concordata. Al successo l'action ha già
 * messo il cookie firmato: `useFormAction` fa `router.refresh()` e la pagina
 * torna dal server con la lista file (o il modulo di invio). Qui non c'è
 * nessuno stato "sbloccato" lato client — sarebbe una finzione: chi decide è
 * il cookie, e a decidere sul serio è il server.
 */
export function ShareUnlockForm({ token }: { token: string }) {
  const [state, action, pending] = useFormAction(unlockShareAction, EMPTY);

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />

      <div className="flex items-start gap-3 rounded-xl border bg-muted/40 p-3">
        <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">
          Questo link è protetto da password. Inseriscila per continuare: l&apos;hai
          ricevuta da chi te l&apos;ha inviato.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="share-password">Password</Label>
        <Input
          id="share-password"
          name="password"
          type="password"
          autoComplete="off"
          autoFocus
          required
          disabled={pending}
        />
      </div>

      {state.error ? (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      ) : null}

      <Button type="submit" className="h-11 w-full" disabled={pending}>
        {pending ? "Verifica…" : "Sblocca"}
      </Button>
    </form>
  );
}
