"use client";

import { useActionState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  saveRegistrationCapAction,
  saveRegistrationLegalAction,
  setRegistrationSwitchAction,
} from "@/modules/platform/platform.actions";
import type { RegistrationActivity, RegistrationPanel } from "@/modules/platform/platform.service";
import { TONE_CLASS, TONE_PANEL_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import { formatDateTime } from "../_components/labels";
import { Feedback, Field } from "./form-parts";

/**
 * Un interruttore: stato, cio' che manca, motivo e pulsante. Spegnere non chiede altro che il motivo.
 * L'elenco di cio' che manca si vede anche con l'interruttore acceso: se una precondizione cade (SMTP
 * tolto, fascia di nuovo provvisoria) le registrazioni si fermano da sole e il badge dice "Accesa ma ferma".
 */
export function SwitchCard({
  kind,
  title,
  description,
  open,
  missing,
}: {
  kind: "email";
  title: string;
  description: string;
  open: boolean;
  missing: string[];
}) {
  const [state, formAction, pending] = useActionState(setRegistrationSwitchAction, {});
  const opening = !open;
  const blocked = opening && missing.length > 0;
  const stalled = open && missing.length > 0;
  const id = `reg-${kind}`;
  return (
    <Card>
      <form action={formAction} className="contents">
        <CardHeader>
          <h3 className="text-base font-semibold leading-none">{title}</h3>
          <CardDescription>{description}</CardDescription>
          <CardAction>
            <Badge className={cn("border-transparent", stalled ? TONE_CLASS.warning : open ? TONE_CLASS.success : TONE_CLASS.neutral)}>
              {stalled ? "Accesa ma ferma" : open ? "Aperta" : "Chiusa"}
            </Badge>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-3">
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="enabled" value={opening ? "true" : "false"} />
          {missing.length > 0 && (
            <div className={cn("rounded-lg border p-3 text-sm", TONE_PANEL_CLASS.warning)}>
              <p className="font-medium">{open ? "Le registrazioni sono ferme finché manca:" : "Per aprire manca:"}</p>
              <ul className="list-disc pl-5">
                {missing.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </div>
          )}
          <Field id={`${id}-reason`} label="Motivo (almeno 10 caratteri)">
            <Input id={`${id}-reason`} name="reason" required minLength={10} maxLength={500} />
          </Field>
          <Button type="submit" disabled={pending || blocked} variant={opening ? "default" : "outline"}>
            {opening ? "Apri la registrazione" : "Chiudi la registrazione"}
          </Button>
          <Feedback state={state} />
        </CardContent>
      </form>
    </Card>
  );
}

function LegalCard({ state: current }: { state: RegistrationPanel["state"] }) {
  const [state, formAction, pending] = useActionState(saveRegistrationLegalAction, {});
  return (
    <Card>
      <form action={formAction} className="contents">
        <CardHeader>
          <h3 className="text-base font-semibold leading-none">Testi legali</h3>
          <CardDescription>
            Chi si registra deve accettarli. Indirizzo (solo https) e versione vanno insieme; cambiando la versione si
            distingue chi ha accettato quale testo.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field id="reg-terms-url" label="Termini di servizio: indirizzo">
              <Input id="reg-terms-url" name="termsUrl" defaultValue={current.terms?.url ?? ""} placeholder="https://" inputMode="url" maxLength={500} />
            </Field>
            <Field id="reg-terms-version" label="Termini: versione">
              <Input id="reg-terms-version" name="termsVersion" defaultValue={current.terms?.version ?? ""} maxLength={40} />
            </Field>
            <Field id="reg-privacy-url" label="Informativa privacy: indirizzo">
              <Input id="reg-privacy-url" name="privacyUrl" defaultValue={current.privacy?.url ?? ""} placeholder="https://" inputMode="url" maxLength={500} />
            </Field>
            <Field id="reg-privacy-version" label="Informativa: versione">
              <Input id="reg-privacy-version" name="privacyVersion" defaultValue={current.privacy?.version ?? ""} maxLength={40} />
            </Field>
          </div>
          <Field id="reg-legal-reason" label="Motivo (almeno 10 caratteri)">
            <Input id="reg-legal-reason" name="reason" required minLength={10} maxLength={500} />
          </Field>
          <Button type="submit" disabled={pending}>
            Salva i testi legali
          </Button>
          <Feedback state={state} />
        </CardContent>
      </form>
    </Card>
  );
}

function CapCard({ dailyCap }: { dailyCap: number }) {
  const [state, formAction, pending] = useActionState(saveRegistrationCapAction, {});
  return (
    <Card>
      <form action={formAction} className="contents">
        <CardHeader>
          <h3 className="text-base font-semibold leading-none">Tetto giornaliero</h3>
          <CardDescription>
            Quante aziende nuove al giorno si possono creare da sole. Oltre il tetto la registrazione si ferma fino al giorno dopo.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field id="reg-cap" label="Aziende nuove al giorno" hint="Da 1 a 1000">
              <Input id="reg-cap" name="registrationDailyCap" defaultValue={dailyCap} required inputMode="numeric" />
            </Field>
          </div>
          <Field id="reg-cap-reason" label="Motivo (almeno 10 caratteri)">
            <Input id="reg-cap-reason" name="reason" required minLength={10} maxLength={500} />
          </Field>
          <Button type="submit" disabled={pending}>
            Salva il tetto
          </Button>
          <Feedback state={state} />
        </CardContent>
      </form>
    </Card>
  );
}

/** Il riquadro "Registrazioni": sola lettura, solo numeri e una data (mai le email di chi aspetta). */
export function RegistrationActivityCard({ activity, dailyCap }: { activity: RegistrationActivity; dailyCap: number }) {
  const full = activity.recentOrganizations >= dailyCap;
  return (
    <Card>
      <CardHeader>
        <h3 className="text-base font-semibold leading-none">Registrazioni</h3>
        <CardDescription>Cosa sta succedendo adesso. Solo numeri: le email di chi non ha ancora confermato non si vedono.</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-sm text-muted-foreground">In attesa di conferma</dt>
            <dd className="text-2xl font-semibold tabular-nums">{activity.pending}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">Aziende nuove nelle ultime 24 ore</dt>
            <dd className={cn("text-2xl font-semibold tabular-nums", full && "text-destructive")}>
              {activity.recentOrganizations} <span className="text-sm font-normal text-muted-foreground">di {dailyCap}</span>
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">Ultimo tetto raggiunto</dt>
            <dd className="text-2xl font-semibold tabular-nums">{activity.lastCapReachedAt ? formatDateTime(activity.lastCapReachedAt) : "Mai"}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">Ultimo contatore delle richieste esaurito</dt>
            <dd className="text-2xl font-semibold tabular-nums">
              {activity.lastRequestsCapReachedAt ? formatDateTime(activity.lastRequestsCapReachedAt) : "Mai"}
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}

/** La scheda "Registrazione": un interruttore (spento di default), testi legali e tetto. */
export function RegistrationSection({ panel }: { panel: RegistrationPanel }) {
  return (
    <div className="space-y-4">
      <div>
        <SwitchCard
          kind="email"
          title="Registrazione con email"
          description="Chi arriva sul modulo riceve un link di conferma e sceglie la password."
          open={panel.state.email}
          missing={panel.missing.email}
        />
      </div>
      <LegalCard state={panel.state} />
      <CapCard dailyCap={panel.state.dailyCap} />
    </div>
  );
}
