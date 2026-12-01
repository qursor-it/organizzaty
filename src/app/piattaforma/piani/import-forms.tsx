"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { saveDeletionSettingsAction } from "@/modules/platform/platform.actions";
import { Feedback, Field } from "./form-parts";

/** Interruttore dell'importazione degli archivi (C3): stesso schema degli interruttori delle cancellazioni. */
export function ImportSwitchCard({ enabled }: { enabled: boolean }) {
  const [state, formAction, pending] = useActionState(saveDeletionSettingsAction, {});
  return (
    <Card>
      <form action={formAction} className="contents">
        <input type="hidden" name="switch" value="importEnabled" />
        <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
        <CardHeader>
          <h3 className="text-base font-semibold leading-none">
            Importazione di archivi <span className="text-sm font-normal text-muted-foreground">{enabled ? "acceso" : "spento"}</span>
          </h3>
          <CardDescription>
            Permette agli owner di un&apos;azienda vuota di caricare un archivio di Organizzaty. Accendere solo dopo aver configurato il
            CORS e la lifecycle del bucket (vedi DEPLOYMENT).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Field id="import-reason" label="Motivo (almeno 10 caratteri)">
            <Input id="import-reason" name="reason" required minLength={10} maxLength={500} />
          </Field>
          <Button type="submit" variant={enabled ? "outline" : "default"} disabled={pending}>
            {enabled ? "Spegni" : "Accendi"}
          </Button>
          <Feedback state={state} />
        </CardContent>
      </form>
    </Card>
  );
}
