"use client";

import { useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { PlusCircle } from "lucide-react";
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
import { statusOptions } from "@/lib/status-badge";
import { useActionToast } from "../_components/use-action-toast";
import { useActionSuccess } from "../_components/use-action-success";
import {
  createAccountAction,
  createMovementAction,
  type MoneyState,
} from "./actions";

const ACCOUNT_TYPE_OPTIONS = statusOptions("moneyAccount");

const ACCOUNT_FORM_ID = "money-account-create-form";
const MOVEMENT_FORM_ID = "money-movement-create-form";

export function CreateAccountDialog() {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(
    createAccountAction,
    {} as MoneyState,
  );
  useActionToast(state);

  useActionSuccess(state, () => setOpen(false));

  return (
    <>
      <Button writes size="sm" onClick={() => setOpen(true)}>
        <PlusCircle className="mr-2 h-4 w-4" />
        Nuovo conto
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Nuovo conto"
        className="sm:max-w-md"
        footer={
          <ModalFormFooter
            formId={ACCOUNT_FORM_ID}
            submitLabel="Crea conto"
            pendingLabel="Creazione…"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state.error}
          />
        }
      >
        <form id={ACCOUNT_FORM_ID} action={action} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="ac-name">Nome</Label>
            <Input id="ac-name" name="name" required placeholder="es. Conto BancaSella" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ac-type">Tipo</Label>
            <Select name="type" defaultValue="company_account">
              <SelectTrigger id="ac-type" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ACCOUNT_TYPE_OPTIONS.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ac-balance">Saldo iniziale (€)</Label>
            <Input
              id="ac-balance"
              name="initialBalance"
              type="number"
              step="0.01"
              defaultValue="0"
            />
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}

export function CreateMovementDialog({
  accounts,
}: {
  accounts: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(
    createMovementAction,
    {} as MoneyState,
  );
  useActionToast(state);

  useActionSuccess(state, () => setOpen(false));

  return (
    <>
      <Button writes size="sm" onClick={() => setOpen(true)}>
        <PlusCircle className="mr-2 h-4 w-4" />
        Nuovo movimento
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Nuovo movimento"
        className="sm:max-w-md"
        footer={
          <ModalFormFooter
            formId={MOVEMENT_FORM_ID}
            submitLabel="Registra movimento"
            pendingLabel="Registrazione…"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state.error}
          />
        }
      >
        <form id={MOVEMENT_FORM_ID} action={action} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Da (conto)</Label>
              <Select name="fromAccountId" defaultValue="_ext">
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="_ext">— Esterno</SelectItem>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>A (conto)</Label>
              <Select name="toAccountId" defaultValue="_ext">
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="_ext">— Esterno</SelectItem>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="mv-amount">Importo (€)</Label>
              <Input
                id="mv-amount"
                name="amount"
                type="number"
                required
                step="0.01"
                min="0.01"
                placeholder="0.00"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="mv-date">Data</Label>
              <Input id="mv-date" name="movementDate" type="date" />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="mv-reason">Causale</Label>
            <Input
              id="mv-reason"
              name="reason"
              placeholder="Descrizione del movimento"
            />
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
