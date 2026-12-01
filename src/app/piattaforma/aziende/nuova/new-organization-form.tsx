"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { createOrganizationAction } from "./actions";

export function NewOrganizationForm({
  plans,
  defaultPlanKey,
  trialDays,
}: {
  plans: { key: string; name: string }[];
  defaultPlanKey: string;
  trialDays: number;
}) {
  const [state, formAction, pending] = useActionState(createOrganizationAction, {});
  const [start, setStart] = useState("trial");

  if (state.ok && state.organizationId) {
    return (
      <div className="space-y-3">
        <Alert variant="success">
          <CheckCircle2 />
          <AlertTitle>Azienda creata.</AlertTitle>
          <AlertDescription>
            {state.link ? (
              <div className="w-full space-y-2">
                <p>
                  L&apos;invio delle email non e&apos; configurato: manda tu questo link al primo owner. Non verra&apos;
                  mostrato di nuovo.
                </p>
                <Input
                  readOnly
                  value={state.link}
                  aria-label="Link dell'invito"
                  onFocus={(e) => e.currentTarget.select()}
                />
              </div>
            ) : (
              <p>
                {state.emailSent
                  ? "L'email d'invito e' partita."
                  : "L'email d'invito non e' partita: l'invito esiste, ma il primo owner non lo ha ricevuto."}
              </p>
            )}
          </AlertDescription>
        </Alert>
        <Button asChild variant="outline">
          <Link href={`/piattaforma/aziende/${state.organizationId}`}>Apri la scheda dell&apos;azienda</Link>
        </Button>
      </div>
    );
  }

  return (
    <Card className="max-w-3xl">
      <CardContent>
        <form action={formAction} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="org-name">Nome dell&apos;azienda</Label>
              <Input id="org-name" name="name" required maxLength={120} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="org-mode">Modalita&apos; di fatturazione</Label>
              <NativeSelect id="org-mode" name="invoicingMode" defaultValue="azienda">
                <option value="azienda">Azienda</option>
                <option value="professionista">Professionista</option>
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label htmlFor="org-owner-name">Nome del primo owner</Label>
              <Input id="org-owner-name" name="ownerName" required maxLength={120} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="org-owner-email">Email del primo owner</Label>
              <Input id="org-owner-email" name="ownerEmail" type="email" required maxLength={254} />
              <p className="text-xs text-muted-foreground">
                Deve essere un indirizzo senza account: una persona ha una sola azienda.
              </p>
            </div>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Partenza</legend>
            {[
              ["trial", `In prova (${trialDays} giorni)`],
              ["active", "Attiva"],
            ].map(([value, label]) => (
              <Label key={value} className="mr-4 inline-flex gap-2 font-normal">
                <input
                  type="radio"
                  name="startKind"
                  value={value}
                  className="accent-primary"
                  checked={start === value}
                  onChange={() => setStart(value!)}
                />
                {label}
              </Label>
            ))}
            {start === "active" && (
              <div className="space-y-1">
                <Label htmlFor="org-period">Fine del periodo (vuoto = senza scadenza)</Label>
                <Input id="org-period" name="periodEndsAt" type="date" />
              </div>
            )}
          </fieldset>

          <div className="space-y-1">
            <Label htmlFor="org-plan">Fascia</Label>
            <NativeSelect id="org-plan" name="planKey" defaultValue={defaultPlanKey}>
              {plans.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              Limiti di questa azienda (facoltativi: vuoto = come la fascia)
            </legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                ["storageGb", "Spazio (GB)"],
                ["users", "Utenti"],
              ].map(([name, label]) => (
                <div key={name} className="space-y-1">
                  <Label htmlFor={`org-${name}`}>{label}</Label>
                  <Input id={`org-${name}`} name={name} inputMode="numeric" />
                  <Label className="gap-2 font-normal text-muted-foreground">
                    <input type="checkbox" name={`${name}Unlimited`} className="accent-primary" />
                    Nessun limite
                  </Label>
                </div>
              ))}
            </div>
          </fieldset>

          <Button type="submit" disabled={pending}>
            Crea l&apos;azienda e invita l&apos;owner
          </Button>
          {state.error && (
            <p className="text-sm text-destructive" role="alert">
              {state.error}
            </p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
