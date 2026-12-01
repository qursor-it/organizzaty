"use client";

import { useEffect } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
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
import type { MoneyAccountWithBalance } from "@/modules/money/money.types";
import { useActionToast } from "../_components/use-action-toast";
import { updateAccountAction, type MoneyState } from "./actions";

const TYPE_OPTIONS = statusOptions("moneyAccount");

/**
 * Modifica dell'anagrafica di un conto. Aperto dal menu "…" della card: il
 * click sulla card apre l'estratto conto, che è ciò che si fa di continuo,
 * mentre rinominare un conto capita una volta ogni tanto.
 */
export function EditAccountDialog({
  account,
  open,
  onOpenChange,
}: {
  account: MoneyAccountWithBalance | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, action, pending] = useFormAction(
    updateAccountAction,
    {} as MoneyState,
  );
  useActionToast(state);

  useEffect(() => {
    if (state.success) onOpenChange(false);
  }, [state.success, onOpenChange]);

  // Nessun conto selezionato: niente form, quindi niente footer (il bottone
  // di submit non avrebbe un form a cui puntare).
  const formId = account ? `account-edit-${account.id}` : undefined;

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={onOpenChange}
      title="Modifica conto"
      className="sm:max-w-md"
      footer={
        account && formId ? (
          <ModalFormFooter
            formId={formId}
            submitLabel="Salva"
            pending={pending}
            onCancel={() => onOpenChange(false)}
            error={state.error}
          />
        ) : undefined
      }
    >
      {account ? (
        // `key`: rimonta i campi non controllati quando si passa da un conto
        // all'altro, altrimenti resterebbero i valori del conto precedente.
        <form key={account.id} id={formId} action={action} className="space-y-4">
          <input type="hidden" name="id" value={account.id} />
          <div className="space-y-2">
            <Label htmlFor="ae-name">Nome</Label>
            <Input id="ae-name" name="name" required defaultValue={account.name} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ae-type">Tipo</Label>
            <Select name="type" defaultValue={account.type}>
              <SelectTrigger id="ae-type" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TYPE_OPTIONS.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ae-balance">Saldo iniziale (€)</Label>
            <Input
              id="ae-balance"
              name="initialBalance"
              type="number"
              step="0.01"
              defaultValue={account.initialBalance}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="isActive"
              defaultChecked={account.isActive}
              className="h-4 w-4"
            />
            Conto attivo
          </label>
        </form>
      ) : null}
    </ResponsiveModal>
  );
}
