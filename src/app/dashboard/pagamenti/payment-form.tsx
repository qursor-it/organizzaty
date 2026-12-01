"use client";

import { useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { statusOptions } from "@/lib/status-badge";
import { useActionToast } from "../_components/use-action-toast";
import { createPaymentAction, type PaymentState } from "./actions";

const initialState: PaymentState = {};
const METHODS = statusOptions("paymentMethod");

export function PaymentForm({
  clients,
  accounts,
}: {
  clients: { id: string; name: string }[];
  accounts: { id: string; name: string }[];
}) {
  const [state, action, pending] = useFormAction(
    createPaymentAction,
    initialState,
  );
  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });
  const [clientId, setClientId] = useState("");

  return (
    <form action={action} className="grid gap-4 sm:grid-cols-3">
      <div className="space-y-2">
        <Label htmlFor="clientId">Cliente</Label>
        <Combobox
          id="clientId"
          name="clientId"
          value={clientId}
          onValueChange={setClientId}
          options={clients.map((c) => ({ value: c.id, label: c.name }))}
          placeholder="Seleziona…"
          searchPlaceholder="Cerca cliente…"
          className="w-full"
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="amount">Importo €</Label>
        <Input id="amount" name="amount" type="number" required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="method">Metodo</Label>
        <Select name="method" defaultValue="bank_transfer">
          <SelectTrigger id="method" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {METHODS.map((m) => (
              <SelectItem key={m.value} value={m.value}>
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="invoiceId">Fattura (ID, opz.)</Label>
        <Input id="invoiceId" name="invoiceId" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="status">Stato</Label>
        <Select name="status" defaultValue="expected">
          <SelectTrigger id="status" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="expected">expected</SelectItem>
            <SelectItem value="received">received</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="toAccountId">Conto (se received)</Label>
        <Select name="toAccountId" defaultValue="">
          <SelectTrigger id="toAccountId" className="w-full">
            <SelectValue placeholder="Default socio" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">Default socio</SelectItem>
            {accounts.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="sm:col-span-3 flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "…" : "Registra incasso"}
        </Button>
        {state.error ? (
          <span className="text-sm text-destructive">{state.error}</span>
        ) : null}
      </div>
    </form>
  );
}
