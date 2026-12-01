"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { InvoicingMode } from "@/generated/prisma/client";
import type { InvoicingState } from "@/modules/invoices/invoicing-mode.service";
import { ToastForm } from "../_components/toast-form";
import { changeInvoicingModeAction, updateCompanyNumberingAction } from "./actions";

const OPTIONS: { value: InvoicingMode; title: string; text: string }[] = [
  {
    value: "professionista",
    title: "Fattura ogni professionista",
    text: "Ogni persona emette con i propri dati fiscali (profilo) e la propria numerazione. Come ha sempre fatto Organizzaty.",
  },
  {
    value: "azienda",
    title: "Fattura l'azienda",
    text: "Le fatture escono con i dati fiscali dell'azienda e una numerazione sola, qualunque persona le crei.",
  },
];

/**
 * Modalità di fatturazione dell'azienda. Si cambia solo senza fatture create
 * nell'anno e solo l'owner: gli altri vedono lo stato. Il service rifà comunque
 * tutti i controlli.
 */
export function InvoicingCard({ state, canChangeMode }: { state: InvoicingState; canChangeMode: boolean }) {
  const [mode, setMode] = useState<InvoicingMode>(state.mode);
  const blocked = state.invoicesThisYear > 0;
  const current = OPTIONS.find((o) => o.value === state.mode)!;

  return (
    <Card data-testid="invoicing-card">
      <CardHeader>
        <CardTitle>Modalità di fatturazione</CardTitle>
        <CardDescription>
          Chi emette le fatture di questa azienda. Si cambia a inizio anno, quando non ci sono ancora fatture create,
          per non spezzare la numerazione.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm" data-testid="invoicing-mode-state">
          Modalità attuale: <strong>{current.title}</strong>.{" "}
          {blocked
            ? `Nel ${state.year} sono già state create ${state.invoicesThisYear} fatture: la modalità si potrà cambiare dal 1 gennaio.`
            : `Nel ${state.year} non ci sono ancora fatture create.`}
        </p>

        {canChangeMode ? (
          <ToastForm action={changeInvoicingModeAction} success="Modalità di fatturazione cambiata" className="space-y-3">
            <fieldset className="space-y-2" disabled={blocked}>
              <legend className="sr-only">Modalità di fatturazione</legend>
              {OPTIONS.map((o) => (
                <label key={o.value} className="flex cursor-pointer items-start gap-3 rounded-md border p-3">
                  <input
                    type="radio"
                    name="mode"
                    value={o.value}
                    checked={mode === o.value}
                    onChange={() => setMode(o.value)}
                    className="mt-1"
                  />
                  <span className="space-y-0.5">
                    <span className="block text-sm font-medium">{o.title}</span>
                    <span className="block text-sm text-muted-foreground">{o.text}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <Button type="submit" variant="outline" size="sm" disabled={blocked || mode === state.mode}>
              Cambia modalità
            </Button>
          </ToastForm>
        ) : (
          <p className="text-sm text-muted-foreground">{current.text} La modalità la cambia solo l&apos;owner.</p>
        )}

        {/* Numero iniziale dell'azienda: per chi arriva da un altro gestionale a metà anno. */}
        {canChangeMode ? (
          <ToastForm action={updateCompanyNumberingAction} success="Numerazione dell'azienda salvata" className="space-y-2">
            <p className="text-sm text-muted-foreground" data-testid="company-next-number">
              Prossimo numero dell&apos;azienda: <strong>{state.companyNextNumber}</strong>
              {state.companyInvoicesThisYear > 0 ? " (la numerazione dell'azienda è già in uso quest'anno)" : ""}
            </p>
            <fieldset className="flex flex-wrap items-end gap-3" disabled={state.companyInvoicesThisYear > 0}>
              <div className="space-y-1.5">
                <Label htmlFor="company-prefix">Prefisso</Label>
                <Input id="company-prefix" name="prefix" defaultValue={state.companyPrefix} className="w-28" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="company-next">Prossimo numero dell&apos;anno</Label>
                <Input
                  id="company-next"
                  name="nextSequence"
                  type="number"
                  min={1}
                  defaultValue={state.companyNextNumber.split("-").at(-1)?.replace(/^0+/, "") || 1}
                  className="w-32"
                />
              </div>
              <Button type="submit" variant="outline" size="sm">
                Salva numerazione
              </Button>
            </fieldset>
          </ToastForm>
        ) : null}
      </CardContent>
    </Card>
  );
}
