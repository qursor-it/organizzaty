"use client";

import { useActionState, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { MODULE_KEYS } from "@/lib/access-control/modules";
import {
  savePlanAction,
  savePlatformSettingsAction,
} from "@/modules/platform/platform.actions";
import { TONE_CLASS, TONE_PANEL_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import type { PlanRow, PlatformSettingsRow } from "@/modules/platform/platform.service";
import { Feedback, Field } from "./form-parts";

const GIB = 1024 ** 3;

const numberOrEmpty = (value: number | null, scale: number) =>
  value === null ? "" : String(Math.round((value / scale) * 100) / 100);

/** Una fascia: una riga di valori, evidenziata finche' sono quelli di prova del seed. */
export function PlanForm({ plan }: { plan: PlanRow }) {
  const [state, formAction, pending] = useActionState(savePlanAction, {});
  const [mode, setMode] = useState(plan.allModules ? "all" : "list");
  const id = `plan-${plan.id}`;
  return (
    <Card
      data-provisional={plan.provisional ? "true" : undefined}
      className={cn(plan.provisional && TONE_PANEL_CLASS.warning)}
    >
      <form action={formAction} className="contents">
        <CardHeader>
          <h3 className="text-base font-semibold leading-none">
            {plan.name} <span className="font-mono text-xs text-muted-foreground">{plan.key}</span>
          </h3>
          <CardDescription className="tabular-nums">{plan.organizations} aziende</CardDescription>
          {plan.provisional && (
            <CardAction>
              <Badge className={cn("border-transparent", TONE_CLASS.warning)}>Valori provvisori</Badge>
            </CardAction>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          <input type="hidden" name="planId" value={plan.id} />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Field id={`${id}-name`} label="Nome">
              <Input id={`${id}-name`} name="name" defaultValue={plan.name} required maxLength={60} />
            </Field>
            <Field id={`${id}-price`} label="Prezzo (euro al mese)">
              <Input
                id={`${id}-price`}
                name="priceEuro"
                defaultValue={numberOrEmpty(plan.priceCents, 100)}
                placeholder="da decidere"
                inputMode="decimal"
              />
            </Field>
            <Field id={`${id}-storage`} label="Spazio (GB)" hint="Vuoto = nessun limite">
              <Input
                id={`${id}-storage`}
                name="storageGb"
                defaultValue={numberOrEmpty(plan.storageLimitBytes, GIB)}
                placeholder="nessun limite"
                inputMode="decimal"
              />
            </Field>
            <Field id={`${id}-users`} label="Utenti" hint="Vuoto = nessun limite">
              <Input
                id={`${id}-users`}
                name="users"
                defaultValue={plan.userLimit ?? ""}
                placeholder="nessun limite"
                inputMode="numeric"
              />
            </Field>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Moduli</legend>
            {[
              ["all", "Tutti"],
              ["list", "Solo questi"],
            ].map(([value, label]) => (
              <Label key={value} className="mr-4 inline-flex gap-2 font-normal">
                <input
                  type="radio"
                  name="modulesMode"
                  value={value}
                  className="accent-primary"
                  checked={mode === value}
                  onChange={() => setMode(value!)}
                />
                {label}
              </Label>
            ))}
            {mode === "list" && (
              <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
                {MODULE_KEYS.map((key) => (
                  <Label key={key} className="gap-2 font-normal">
                    <input
                      type="checkbox"
                      name="modules"
                      value={key}
                      className="accent-primary"
                      defaultChecked={plan.modules.includes(key)}
                    />
                    {key}
                  </Label>
                ))}
              </div>
            )}
          </fieldset>
          <Field id={`${id}-reason`} label="Motivo (almeno 10 caratteri)">
            <Input id={`${id}-reason`} name="reason" required minLength={10} maxLength={500} />
          </Field>
          <Button type="submit" disabled={pending}>
            Salva la fascia
          </Button>
          <Feedback state={state} />
        </CardContent>
      </form>
    </Card>
  );
}

export function SettingsForm({
  settings,
  plans,
}: {
  settings: PlatformSettingsRow;
  plans: { key: string; name: string }[];
}) {
  const [state, formAction, pending] = useActionState(savePlatformSettingsAction, {});
  return (
    <Card>
      <form action={formAction} className="contents">
        <CardHeader>
          <h3 className="text-base font-semibold leading-none">Impostazioni generali</h3>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field id="set-trial" label="Giorni di prova">
              <Input id="set-trial" name="trialDays" defaultValue={settings.trialDays} required inputMode="numeric" />
            </Field>
            <Field id="set-locked" label="Giorni di blocco prima della cancellazione">
              <Input
                id="set-locked"
                name="lockedDeleteDays"
                defaultValue={settings.lockedDeleteDays}
                required
                inputMode="numeric"
              />
            </Field>
            <Field id="set-plan" label="Fascia di prova delle nuove aziende">
              <NativeSelect id="set-plan" name="defaultPlanKey" defaultValue={settings.defaultPlanKey}>
                {plans.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field id="set-reason" label="Motivo (almeno 10 caratteri)">
            <Input id="set-reason" name="reason" required minLength={10} maxLength={500} />
          </Field>
          <Button type="submit" disabled={pending}>
            Salva le impostazioni
          </Button>
          <Feedback state={state} />
        </CardContent>
      </form>
    </Card>
  );
}
