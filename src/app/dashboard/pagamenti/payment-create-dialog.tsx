"use client";

import { useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { PlusCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { statusOptions } from "@/lib/status-badge";
import { useActionToast } from "../_components/use-action-toast";
import { useActionSuccess } from "../_components/use-action-success";
import { TaxSetAsideFields } from "../fatture/tax-set-aside-fields";
import { createPaymentAction, type PaymentState } from "./actions";

const METHOD_LABELS = statusOptions("paymentMethod");

const FORM_ID = "payment-create-form";

export function PaymentCreateDialog({
  clients,
  accounts,
  defaultDate,
}: {
  clients: { id: string; name: string }[];
  accounts: { id: string; name: string }[];
  defaultDate: string;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(
    createPaymentAction,
    {} as PaymentState,
  );
  useActionToast(state);
  const [clientId, setClientId] = useState("");

  useActionSuccess(state, () => {
    setOpen(false);
    setClientId("");
  });

  return (
    <>
      <Button writes onClick={() => setOpen(true)}>
        <PlusCircle className="mr-2 h-4 w-4" />
        Nuovo incasso
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Registra incasso"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Registra incasso"
            pendingLabel="Registrazione…"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state?.error}
          />
        }
      >
        <form id={FORM_ID} action={action}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="pay-client">Cliente *</Label>
              <Combobox
                id="pay-client"
                name="clientId"
                value={clientId}
                onValueChange={setClientId}
                options={clients.map((c) => ({ value: c.id, label: c.name }))}
                placeholder="Seleziona cliente…"
                searchPlaceholder="Cerca cliente…"
                className="w-full"
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="pay-desc">Descrizione</Label>
              <Input id="pay-desc" name="notes" placeholder="es. Acconto progetto sito" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pay-amount">Importo € *</Label>
              <Input id="pay-amount" name="amount" type="number" required min="0" step="0.01" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pay-date">Data *</Label>
              <Input
                id="pay-date"
                name="paymentDate"
                type="date"
                required
                defaultValue={defaultDate}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pay-method">Metodo</Label>
              <Select name="method" defaultValue="bank_transfer">
                <SelectTrigger id="pay-method" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {METHOD_LABELS.map((m) => (
                    <SelectItem key={m.value} value={m.value}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="pay-account">Incassato sul conto *</Label>
              <Select name="toAccountId" required defaultValue="">
                <SelectTrigger id="pay-account" className="w-full">
                  <SelectValue placeholder="Seleziona…" />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {/* L'incasso nasce sempre ricevuto: l'accantonamento ha sempre senso. */}
            <TaxSetAsideFields accounts={accounts} idPrefix="pay-create-tax" className="sm:col-span-2" />
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
