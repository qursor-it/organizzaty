"use client";

import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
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
import { useActionSuccess } from "../../_components/use-action-success";
import { useActionToast } from "../../_components/use-action-toast";
import { useFormAction } from "../../_components/use-form-action";
import { receiveExpectedPaymentAction, type PaymentState } from "../../pagamenti/actions";
import { TaxSetAsideFields } from "../tax-set-aside-fields";

/**
 * «Segna ricevuto» su un incasso atteso della scheda fattura: lo stesso
 * incasso diventa ricevuto sul conto scelto, invece di registrarne uno nuovo
 * accanto (che lascerebbe l'atteso a gonfiare le previsioni). L'importo è
 * quello atteso; si sceglie solo dove e quando è entrato.
 */
export function ReceiveExpectedDialog({
  paymentId,
  label,
  amount,
  accounts,
  defaultDate,
  marcaDaBolloAmount = 0,
}: {
  paymentId: string;
  label: string;
  amount: number;
  accounts: { id: string; name: string }[];
  /** Marca da bollo della fattura (0 se non applicata). */
  marcaDaBolloAmount?: number;
  /** Oggi a Roma, "YYYY-MM-DD". */
  defaultDate: string;
}) {
  const [open, setOpen] = useState(false);
  const formId = `receive-expected-${paymentId}`;
  const [state, action, pending] = useFormAction(receiveExpectedPaymentAction, {} as PaymentState);
  // L'errore resta nel footer accanto al bottone: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });
  useActionSuccess(state, () => setOpen(false));

  return (
    <>
      <Button writes type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        <CheckCircle2 className="size-4" />
        Segna ricevuto
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Segna come ricevuto"
        headerExtra={
          <p className="text-sm text-muted-foreground">
            {label} ·{" "}
            <span className="font-semibold text-foreground tabular-nums">{formatEur(amount)}</span>
          </p>
        }
        className="sm:max-w-md"
        footer={
          <ModalFormFooter
            formId={formId}
            submitLabel="Segna ricevuto"
            pendingLabel="Registrazione…"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state.error}
          />
        }
      >
        <form id={formId} action={action} className="grid gap-4">
          <input type="hidden" name="id" value={paymentId} />
          <div className="space-y-2">
            <Label htmlFor={`${formId}-account`}>Conto di accredito *</Label>
            {accounts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nessun conto disponibile. Crea prima un conto nella sezione Soldi.
              </p>
            ) : (
              <Select
                name="toAccountId"
                defaultValue={accounts.length === 1 ? accounts[0].id : undefined}
              >
                <SelectTrigger id={`${formId}-account`} className="w-full">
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
            <Label htmlFor={`${formId}-date`}>Data incasso *</Label>
            <Input
              id={`${formId}-date`}
              name="paymentDate"
              type="date"
              required
              defaultValue={defaultDate}
            />
          </div>
          {accounts.length > 0 ? (
            <TaxSetAsideFields
              accounts={accounts}
              marcaDaBolloAmount={marcaDaBolloAmount}
              idPrefix={`${formId}-tax`}
            />
          ) : null}
        </form>
      </ResponsiveModal>
    </>
  );
}
