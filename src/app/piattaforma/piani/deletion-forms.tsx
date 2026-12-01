"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { saveDeletionSettingsAction } from "@/modules/platform/platform.actions";
import type { PlatformSettingsRow } from "@/modules/platform/platform.service";
import type { DeletionPreview, DeletionPreviewItem } from "@/modules/subscriptions/subscription.deletion-preview";
import { Feedback, Field } from "./form-parts";

function PreviewList({ items, empty }: { items: DeletionPreviewItem[]; empty: string }) {
  if (items.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-1 text-sm">
      {items.map((i) => (
        <li key={i.organizationId} className="text-xs">
          <Link href={`/piattaforma/aziende/${i.organizationId}`} className="font-medium underline">
            {i.name}
          </Link>{" "}
          <span className="font-sans text-muted-foreground">
            {i.ready ? "(il prossimo giro la eseguirebbe)" : "(in attesa di interruttore o avviso finale)"}
          </span>
        </li>
      ))}
    </ul>
  );
}

function SwitchCard({
  name,
  title,
  description,
  enabled,
  items,
  empty,
}: {
  name: "deletionRunEnabled" | "autoDeleteLocked";
  title: string;
  description: string;
  enabled: boolean;
  items: DeletionPreviewItem[];
  empty: string;
}) {
  const [state, formAction, pending] = useActionState(saveDeletionSettingsAction, {});
  return (
    <Card>
      <form action={formAction} className="contents">
        <input type="hidden" name="switch" value={name} />
        <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
        <CardHeader>
          <h3 className="text-base font-semibold leading-none">
            {title} <span className="text-sm font-normal text-muted-foreground">{enabled ? "acceso" : "spento"}</span>
          </h3>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1">
            <p className="text-sm font-medium">Cosa verrebbe cancellato adesso</p>
            <PreviewList items={items} empty={empty} />
            <p className="text-xs text-muted-foreground">
              Un giro lavora al massimo 4 minuti: con molte aziende servono più giri. Le richieste già partite (oltre il punto di non ritorno) ripartono
              subito all&apos;accensione, senza nuovo avviso.
            </p>
          </div>
          <Field id={`del-${name}-reason`} label="Motivo (almeno 10 caratteri)">
            <Input id={`del-${name}-reason`} name="reason" required minLength={10} maxLength={500} />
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

export function DeletionSettingsSection({ settings, preview }: { settings: PlatformSettingsRow; preview: DeletionPreview }) {
  const [state, formAction, pending] = useActionState(saveDeletionSettingsAction, {});
  return (
    <div className="space-y-4">
      <Card>
        <form action={formAction} className="contents">
          <CardHeader>
            <h3 className="text-base font-semibold leading-none">Durate</h3>
            <CardDescription>I giorni di blocco si cambiano nelle impostazioni generali.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="del-grace" label="Giorni di ripensamento" hint="Almeno 7">
                <Input id="del-grace" name="deletionGraceDays" defaultValue={settings.deletionGraceDays} required inputMode="numeric" />
              </Field>
              <Field id="del-retention" label="Conservazione delle prove di accettazione (mesi)">
                <Input
                  id="del-retention"
                  name="legalAcceptanceRetentionMonths"
                  defaultValue={settings.legalAcceptanceRetentionMonths}
                  required
                  inputMode="numeric"
                />
              </Field>
            </div>
            <Field id="del-reason" label="Motivo (almeno 10 caratteri)">
              <Input id="del-reason" name="reason" required minLength={10} maxLength={500} />
            </Field>
            <Button type="submit" disabled={pending}>
              Salva le durate
            </Button>
            <Feedback state={state} />
          </CardContent>
        </form>
      </Card>
      <SwitchCard
        name="deletionRunEnabled"
        title="Esecuzione delle cancellazioni"
        description="Spenta, nessuna cancellazione parte. Per accenderla servono la posta in uscita e APP_URL. Spegnere ferma i lotti entro il successivo."
        enabled={settings.deletionRunEnabled}
        items={preview.dueRequests}
        empty="Nessuna richiesta scaduta."
      />
      <SwitchCard
        name="autoDeleteLocked"
        title="Cancellazione automatica delle aziende bloccate"
        description="Le aziende bloccate oltre i giorni di blocco, con avviso finale, diventano richieste di cancellazione. Serve anche l'esecuzione accesa."
        enabled={settings.autoDeleteLocked}
        items={preview.lockedExpired}
        empty="Nessuna azienda bloccata oltre i giorni."
      />
    </div>
  );
}
