"use client";

import { useEffect, useState } from "react";
import { CalendarX2, Check } from "lucide-react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  declineProposalPublicAction,
  selectSlotsPublicAction,
  type PublicProposalState,
} from "./actions";
import { Alert, AlertDescription } from "@/components/ui/alert";

const EMPTY: PublicProposalState = {};

export interface PublicSlot {
  id: string;
  /** Etichetta già formattata sul server (fuso Europe/Rome, non del browser). */
  label: string;
  day: string;
  time: string;
}

/**
 * Form di risposta del destinatario esterno. Tutto lo stato di selezione è
 * client-side per poter disabilitare l'invio quando non c'è nulla selezionato:
 * un invio vuoto azzererebbe la selezione precedente senza spiegare perché.
 */
export function ProposalResponseForm({
  token,
  slots,
  initialSelected,
  declined,
}: {
  token: string;
  slots: PublicSlot[];
  initialSelected: string[];
  declined: boolean;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set(initialSelected));
  const [sendState, sendAction, sending] = useFormAction(selectSlotsPublicAction, EMPTY);
  const [declineState, declineAction, declining] = useFormAction(
    declineProposalPublicAction,
    EMPTY,
  );
  const [sent, setSent] = useState<"selected" | "declined" | null>(null);

  useEffect(() => {
    if (sendState.success) setSent("selected");
  }, [sendState]);
  useEffect(() => {
    if (declineState.success) setSent("declined");
  }, [declineState]);

  function toggle(id: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  if (sent === "selected") {
    const scelti = slots.filter((s) => selected.has(s.id));
    return (
      <Thanks
        title="Grazie, ci siamo!"
        body={
          scelti.length === 1
            ? "Abbiamo registrato la tua disponibilità. Ti confermiamo a breve."
            : "Abbiamo registrato le tue disponibilità. Ti confermiamo a breve quale orario abbiamo fissato."
        }
        onEdit={() => setSent(null)}
      >
        <ul className="space-y-1 text-sm">
          {scelti.map((s) => (
            <li key={s.id} className="flex items-start gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>{s.label}</span>
            </li>
          ))}
        </ul>
      </Thanks>
    );
  }

  if (sent === "declined") {
    return (
      <Thanks
        title="Grazie per averci avvisato"
        body="Abbiamo segnalato che nessuno di questi orari va bene. Ti proporremo altre date al più presto."
        onEdit={() => setSent(null)}
      />
    );
  }

  const errore = sendState.error ?? declineState.error;
  const count = selected.size;
  const nessunaScelta = count === 0;
  const ctaLabel = sending
    ? "Invio…"
    : nessunaScelta
      ? "Invia disponibilità"
      : `Invia disponibilità (${count} ${count === 1 ? "orario" : "orari"})`;

  return (
    <div className="space-y-5">
      {declined ? (
        <Alert variant="warning">
          <AlertDescription>
            Ci hai già segnalato che nessuno di questi orari va bene. Se la
            situazione è cambiata puoi comunque selezionarne uno.
          </AlertDescription>
        </Alert>
      ) : null}

      <form action={sendAction} className="space-y-4">
        <input type="hidden" name="token" value={token} />
        <fieldset>
          <legend className="mb-1 text-sm font-semibold">
            Quali orari ti vanno bene?
          </legend>
          <p className="mb-3 text-xs text-muted-foreground">
            Puoi sceglierne anche più di uno: fisseremo la call su uno di
            questi.
          </p>
          <div className="space-y-2">
            {slots.map((slot) => {
              const checked = selected.has(slot.id);
              return (
                <label
                  key={slot.id}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-xl border p-4 transition-colors",
                    "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/40 has-[:focus-visible]:ring-offset-2",
                    checked
                      ? "border-primary bg-primary/5"
                      : "hover:border-muted-foreground/40",
                  )}
                >
                  {/* Checkbox reale ma invisibile: resta il target di focus/tab e
                      partecipa al submit del form (name="slotIds"). Il quadratino
                      qui sotto è solo la resa visiva, pilotata dallo stesso `checked`. */}
                  <input
                    type="checkbox"
                    name="slotIds"
                    value={slot.id}
                    checked={checked}
                    onChange={(e) => toggle(slot.id, e.target.checked)}
                    className="sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-md border transition-colors",
                      checked
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-input",
                    )}
                  >
                    {checked ? <Check className="size-3" strokeWidth={3} /> : null}
                  </span>
                  <span className="min-w-0">
                    {/* Solo l'iniziale: `capitalize` renderebbe "Sabato 15 Agosto". */}
                    <span className="block text-sm font-medium first-letter:uppercase">
                      {slot.day}
                    </span>
                    <span className="block text-sm text-muted-foreground tabular-nums">
                      {slot.time}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <Button type="submit" className="h-11 w-full" disabled={sending || nessunaScelta}>
          {ctaLabel}
        </Button>
        {nessunaScelta ? (
          <p className="text-center text-xs text-muted-foreground">
            Seleziona almeno un orario, oppure dicci che nessuno va bene.
          </p>
        ) : null}
      </form>

      <form action={declineAction} className="border-t pt-4 text-center">
        <input type="hidden" name="token" value={token} />
        <Button
          type="submit"
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          disabled={declining}
        >
          <CalendarX2 className="mr-1.5 size-3.5" />
          {declining ? "Invio…" : "Nessuno di questi orari va bene"}
        </Button>
      </form>

      {errore ? (
        <p role="alert" className="text-center text-sm text-destructive">
          {errore}
        </p>
      ) : null}
    </div>
  );
}

function Thanks({
  title,
  body,
  children,
  onEdit,
}: {
  title: string;
  body: string;
  children?: React.ReactNode;
  onEdit: () => void;
}) {
  return (
    <div className="space-y-4 text-center">
      <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/10">
        <Check className="size-6 text-primary" />
      </div>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{body}</p>
      </div>
      {children ? <div className="text-left">{children}</div> : null}
      <Button type="button" variant="ghost" size="sm" onClick={onEdit}>
        Cambia risposta
      </Button>
    </div>
  );
}
