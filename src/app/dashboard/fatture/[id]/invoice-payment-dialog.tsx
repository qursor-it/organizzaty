"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { formatEur } from "@/lib/format";
import { statusOptions } from "@/lib/status-badge";
import { useActionSuccess } from "../../_components/use-action-success";
import { useActionToast } from "../../_components/use-action-toast";
import { useFormAction } from "../../_components/use-form-action";
import { TaxSetAsideFields } from "../tax-set-aside-fields";
import { registerInvoicePaymentAction, type InvoicePaymentState } from "../actions";

const FORM_ID = "invoice-payment-form";
const METHODS = statusOptions("paymentMethod");

/**
 * «Registra incasso» della scheda fattura: un acconto o il saldo, per
 * l'importo che serve. Parte dal residuo, che è il caso più comune; il conto
 * decide dove entra il movimento.
 */
export function InvoicePaymentDialog({
  invoiceId,
  invoiceNumber,
  residual,
  accounts,
  defaultDate,
  marcaDaBolloAmount = 0,
  variant = "default",
}: {
  invoiceId: string;
  invoiceNumber: string;
  residual: number;
  accounts: { id: string; name: string }[];
  /** Marca da bollo della fattura (0 se non applicata): offre di includerla nella base dell'accantonamento. */
  marcaDaBolloAmount?: number;
  /** Oggi a Roma, "YYYY-MM-DD": il server la calcola, il client non indovina il fuso. */
  defaultDate: string;
  variant?: "default" | "outline";
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(
    registerInvoicePaymentAction,
    {} as InvoicePaymentState,
  );
  // L'errore resta nel footer accanto al bottone: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });
  useActionSuccess(state, () => setOpen(false));

  return (
    <>
      <Button writes variant={variant} onClick={() => setOpen(true)}>
        <Plus />
        Registra incasso
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Registra incasso"
        headerExtra={
          <p className="text-sm text-muted-foreground">
            {invoiceNumber} · da incassare{" "}
            <span className="font-semibold text-foreground tabular-nums">{formatEur(residual)}</span>
          </p>
        }
        className="sm:max-w-md"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Registra incasso"
            pendingLabel="Registrazione…"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state.error}
          />
        }
      >
        <form id={FORM_ID} action={action} className="grid gap-4 sm:grid-cols-2">
          <input type="hidden" name="invoiceId" value={invoiceId} />
          <div className="space-y-2">
            <Label htmlFor="pay-amount">Importo € *</Label>
            <Input
              id="pay-amount"
              name="amount"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0.01"
              required
              defaultValue={residual > 0 ? residual.toFixed(2) : ""}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pay-date">Data incasso *</Label>
            <Input id="pay-date" name="paymentDate" type="date" required defaultValue={defaultDate} />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="pay-account">Conto di accredito *</Label>
            {accounts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nessun conto disponibile. Crea prima un conto nella sezione Soldi.
              </p>
            ) : (
              <Select name="toAccountId" defaultValue={accounts.length === 1 ? accounts[0].id : undefined}>
                <SelectTrigger id="pay-account" className="w-full">
                  <SelectValue placeholder="Seleziona conto…" />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="pay-method">Metodo</Label>
            <Select name="method" defaultValue="bank_transfer">
              <SelectTrigger id="pay-method" className="w-full">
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
            <Label htmlFor="pay-notes">Descrizione</Label>
            <Input id="pay-notes" name="notes" placeholder="Es. acconto 40%" />
          </div>
          {accounts.length > 0 ? (
            <TaxSetAsideFields
              accounts={accounts}
              marcaDaBolloAmount={marcaDaBolloAmount}
              idPrefix="pay-tax"
              className="sm:col-span-2"
            />
          ) : null}
        </form>
      </ResponsiveModal>
    </>
  );
}
