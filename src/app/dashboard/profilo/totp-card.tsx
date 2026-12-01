"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ResponsiveModal } from "@/components/ui/responsive-modal";
import { RecoveryCodes } from "@/components/totp/recovery-codes";
import {
  beginTotpEnrollmentAction,
  confirmTotpEnrollmentAction,
  disableTotpAction,
  regenerateTotpCodesAction,
  type TotpBeginState,
  type TotpCodesState,
  type TotpDisableState,
} from "./totp-actions";

export interface TotpCardProps {
  enabled: boolean;
  /** Data di attivazione gia' formattata (fuso di Roma); null se spento. */
  since: string | null;
  unusedRecoveryCodes: number;
  /** Obbligatorio (amministratore della piattaforma): niente "Disattiva". */
  mandatory: boolean;
}

function ErrorLine({ error }: { error?: string }) {
  if (!error) return null;
  return (
    <p className="text-sm text-destructive" role="alert">
      {error}
    </p>
  );
}

/** I codici appena generati e il pulsante che li dichiara salvati (poi la pagina si rilegge). */
function CodesSaved({ codes, onSaved }: { codes: string[]; onSaved: () => void }) {
  return (
    <div className="space-y-4">
      <p className="text-sm">
        Salva questi codici di recupero in un posto sicuro: ciascuno vale una volta sola e non si possono rivedere.
      </p>
      <RecoveryCodes codes={codes} />
      <Button type="button" onClick={onSaved}>
        Ho salvato i codici
      </Button>
    </div>
  );
}

function EnablePanel() {
  const router = useRouter();
  const [begin, setBegin] = useState<TotpBeginState | null>(null);
  const [starting, startTransition] = useTransition();
  const [state, confirm, confirming] = useActionState<TotpCodesState, FormData>(confirmTotpEnrollmentAction, {});

  if (state.recoveryCodes) return <CodesSaved codes={state.recoveryCodes} onSaved={() => router.refresh()} />;

  if (!begin?.secret) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Spento: entri con la sola password. Attivandolo, al login ti chiediamo anche un codice dell&apos;app di autenticazione.
        </p>
        <ErrorLine error={begin?.error} />
        <Button
          type="button"
          disabled={starting}
          onClick={() => startTransition(async () => setBegin(await beginTotpEnrollmentAction()))}
        >
          Attiva
        </Button>
      </div>
    );
  }

  return (
    <form action={confirm} className="space-y-4">
      <p className="text-sm">Inquadra il QR con la tua app di autenticazione, poi scrivi il primo codice.</p>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`data:image/svg+xml;utf8,${encodeURIComponent(begin.qrSvg ?? "")}`}
        alt="QR code per l'app di autenticazione"
        className="h-44 w-44 rounded-md bg-white p-2"
      />
      <p className="text-xs text-muted-foreground">
        Oppure scrivi a mano questo segreto:{" "}
        <span className="break-all font-mono" data-testid="totp-secret">
          {begin.secret}
        </span>
      </p>
      <div className="max-w-xs space-y-2">
        <Label htmlFor="totp-enroll-code">Codice</Label>
        <Input id="totp-enroll-code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" required />
      </div>
      <ErrorLine error={state.error} />
      <Button type="submit" disabled={confirming}>
        {confirming ? "Verifica in corso…" : "Conferma"}
      </Button>
    </form>
  );
}

function RegeneratePanel({ onDone }: { onDone: () => void }) {
  const [state, action, pending] = useActionState<TotpCodesState, FormData>(regenerateTotpCodesAction, {});
  if (state.recoveryCodes) {
    return (
      <div className="space-y-3">
        <p className="text-sm">Questi sono i nuovi codici di recupero: i vecchi non valgono più.</p>
        <CodesSaved codes={state.recoveryCodes} onSaved={onDone} />
      </div>
    );
  }
  return (
    <form action={action} className="space-y-3">
      <div className="max-w-xs space-y-2">
        <Label htmlFor="totp-regenerate-code">Codice dell&apos;app</Label>
        <Input id="totp-regenerate-code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" required />
      </div>
      <ErrorLine error={state.error} />
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Verifica in corso…" : "Rigenera i codici di recupero"}
      </Button>
    </form>
  );
}

/** Il modulo vive dentro il dialogo: chiudendolo si smonta e alla riapertura l'errore vecchio non c'e' piu'. */
function DisableForm() {
  const [state, action, pending] = useActionState<TotpDisableState, FormData>(disableTotpAction, {});
  return (
    <form action={action} className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="totp-disable-code">Codice dell&apos;app o codice di recupero</Label>
        <Input id="totp-disable-code" name="code" type="text" autoComplete="one-time-code" required />
      </div>
      <ErrorLine error={state.error} />
      <Button type="submit" variant="destructive" disabled={pending}>
        {pending ? "Verifica in corso…" : "Disattiva"}
      </Button>
    </form>
  );
}

function DisableButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" className="text-destructive" onClick={() => setOpen(true)}>
        Disattiva
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Disattivare il codice a due passaggi?"
        description="Chiediamo un codice valido: la password non basta. Dopo la disattivazione chiudiamo tutte le sessioni, anche questa: rientri con la sola password."
      >
        <DisableForm />
      </ResponsiveModal>
    </>
  );
}

function EnabledPanel({ since, unusedRecoveryCodes, mandatory }: TotpCardProps) {
  const router = useRouter();
  const [regenKey, setRegenKey] = useState(0);
  return (
    <div className="space-y-5">
      <p className="text-sm">
        Attivo dal {since}. Codici di recupero non usati: {unusedRecoveryCodes}.
      </p>
      <RegeneratePanel
        key={regenKey}
        onDone={() => {
          setRegenKey((k) => k + 1);
          router.refresh();
        }}
      />
      {mandatory ? (
        <p className="text-sm text-muted-foreground">
          Il codice a due passaggi è obbligatorio per gli amministratori della piattaforma: non si può disattivare.
        </p>
      ) : (
        <DisableButton />
      )}
    </div>
  );
}

export function TotpCard(props: TotpCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Codice a due passaggi</CardTitle>
        <CardDescription>
          Un codice dell&apos;app di autenticazione in più al login (con password). Facoltativo: protegge il tuo
          accesso anche se la password finisse in mani sbagliate.
        </CardDescription>
      </CardHeader>
      <CardContent>{props.enabled ? <EnabledPanel {...props} /> : <EnablePanel />}</CardContent>
    </Card>
  );
}
