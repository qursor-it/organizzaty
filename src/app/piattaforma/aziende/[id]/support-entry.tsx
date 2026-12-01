"use client";

import { useActionState } from "react";
import { ShieldCheck } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { enterSupportAction } from "./actions";

/**
 * "Entra in sola lettura": compare solo se l'azienda ha un consenso vivo (lo decide la pagina).
 * Chiede un motivo breve, ticket o richiesta del cliente: finisce nel registro del cliente.
 */
export function SupportEntry({ organizationId, until }: { organizationId: string; until: string }) {
  const [state, formAction, pending] = useActionState(enterSupportAction, {});
  return (
    <form action={formAction} className="max-w-xl space-y-2">
      <input type="hidden" name="organizationId" value={organizationId} />
      <Alert variant="success">
        <ShieldCheck />
        <AlertDescription>
          Il cliente ha dato il consenso fino al {until}. Si entra in sola lettura e l&apos;ingresso resta scritto nel suo registro.
        </AlertDescription>
      </Alert>
      <Label htmlFor="support-reason">Motivo (ticket o richiesta del cliente)</Label>
      <Input id="support-reason" name="reason" required minLength={5} maxLength={300} />
      <Button type="submit" size="sm" disabled={pending}>
        Entra in sola lettura
      </Button>
      {state.error && <p className="text-sm text-destructive">{state.error}</p>}
    </form>
  );
}
