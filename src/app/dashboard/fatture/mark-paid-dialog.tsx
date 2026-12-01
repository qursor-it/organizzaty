"use client";

import { useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useActionToast } from "../_components/use-action-toast";
import { useActionSuccess } from "../_components/use-action-success";
import { markInvoicePaidWithPaymentAction, type MarkPaidState } from "./actions";
import { formatEur } from "@/lib/format";
import { TaxSetAsideFields } from "./tax-set-aside-fields";

const FORM_ID = "mark-paid-form";

export function MarkPaidDialog({
  invoiceId,
  invoiceNumber,
  totalAmount,
  marcaDaBolloAmount = 0,
  accounts,
}: {
  invoiceId: string;
  invoiceNumber: string;
  totalAmount: number;
  marcaDaBolloAmount?: number;
  accounts: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [createPayment, setCreatePayment] = useState(true);
  const [state, action, pending] = useFormAction(
    markInvoicePaidWithPaymentAction,
    {} as MarkPaidState,
  );
  useActionToast(state);

  useActionSuccess(state, () => setOpen(false));

  return (
    <>
      <Button writes onClick={() => setOpen(true)}>
        <CheckCircle2 />
        Segna come pagata
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Segna fattura come pagata"
        // `description` accetta solo stringhe: il totale in grassetto va
        // quindi in `headerExtra`, che è ReactNode libero.
        headerExtra={
          <p className="text-sm text-muted-foreground">
            {invoiceNumber} · totale{" "}
            <span className="font-semibold text-foreground">
              {formatEur(totalAmount)}
            </span>
          </p>
        }
        className="sm:max-w-md"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Conferma pagamento"
            pendingLabel="Registrazione…"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state.error}
          />
        }
      >
        <form id={FORM_ID} action={action} className="space-y-5">
          <input type="hidden" name="id" value={invoiceId} />

          {/* Toggle crea pagamento automatico */}
          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <p className="text-sm font-medium">Crea pagamento automatico</p>
              <p className="text-xs text-muted-foreground">
                Registra un pagamento e il relativo movimento di cassa
              </p>
            </div>
            <Switch
              checked={createPayment}
              onCheckedChange={setCreatePayment}
            />
            <input
              type="hidden"
              name="createPayment"
              value={createPayment ? "1" : ""}
            />
          </div>

          {createPayment ? (
            <>
              <div className="space-y-2">
                <Label>Conto di accredito</Label>
                {accounts.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Nessun conto disponibile. Crea prima un conto nella sezione Soldi.
                  </p>
                ) : (
                  <Select name="toAccountId">
                    <SelectTrigger className="w-full">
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

              <TaxSetAsideFields
                accounts={accounts}
                marcaDaBolloAmount={marcaDaBolloAmount}
                idPrefix="mark-paid-tax"
              />
            </>
          ) : null}
        </form>
      </ResponsiveModal>
    </>
  );
}
