"use client";

import { useState, type ReactNode } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { useActionSuccess } from "@/app/dashboard/_components/use-action-success";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { EmailAccountData } from "@/modules/email-accounts/email-account.types";
import {
  createEmailAccountAction,
  updateEmailAccountAction,
  type EmailAccountState,
} from "./actions";

const initialState: EmailAccountState = {};

export function Field({
  name,
  label,
  defaultValue,
  type = "text",
  required = false,
  placeholder,
  hint,
}: {
  name: string;
  label: string;
  defaultValue?: string | number;
  type?: string;
  required?: boolean;
  placeholder?: string;
  hint?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <Input
        id={name}
        name={name}
        type={type}
        defaultValue={defaultValue ?? ""}
        required={required}
        placeholder={placeholder}
      />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function FormError({ error }: { error?: string }) {
  return error ? (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  ) : null;
}

/** Nuovo account IMAP/SMTP: il `trigger` decide da dove si apre. */
export function AddAccountDialog({ trigger }: { trigger: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [state, action, pending] = useFormAction(createEmailAccountAction, initialState);
  useActionToast(state, undefined, { errors: false });
  useActionSuccess(state, () => setOpen(false));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Aggiungi account email</DialogTitle>
          <DialogDescription>
            Inserisci le credenziali del tuo account email Aruba (o altro provider IMAP/SMTP)
          </DialogDescription>
        </DialogHeader>
        <form action={action} className="space-y-4">
          <Field name="label" label="Nome" placeholder="es. Info Azienda" required />
          <Field
            name="emailAddress"
            label="Indirizzo email"
            type="email"
            placeholder="info@azienda.it"
            required
          />
          <Field
            name="password"
            label="Password"
            type="password"
            required
            hint="La password viene cifrata e conservata in modo sicuro"
          />

          <button
            type="button"
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="text-sm text-muted-foreground hover:text-foreground"
          >
            {showAdvanced ? "Nascondi" : "Mostra"} impostazioni server
          </button>

          {showAdvanced ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field name="imapHost" label="Server IMAP" defaultValue="imaps.aruba.it" />
              <Field name="imapPort" label="Porta IMAP" type="number" defaultValue={993} />
              <Field name="smtpHost" label="Server SMTP" defaultValue="smtps.aruba.it" />
              <Field name="smtpPort" label="Porta SMTP" type="number" defaultValue={465} />
            </div>
          ) : null}

          <DialogFooter className="items-center gap-3">
            <FormError error={state.error} />
            <Button type="submit" disabled={pending}>
              {pending ? "Aggiunta in corso..." : "Aggiungi"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Modifica credenziali e server: si apre dal menu dell'account. */
export function EditAccountDialog({
  account,
  open,
  onOpenChange,
}: {
  account: EmailAccountData;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, action, pending] = useFormAction(updateEmailAccountAction, initialState);
  useActionToast(state, undefined, { errors: false });
  useActionSuccess(state, () => onOpenChange(false));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Modifica {account.label}</DialogTitle>
          <DialogDescription>{account.emailAddress}</DialogDescription>
        </DialogHeader>
        <form action={action} className="space-y-4">
          <input type="hidden" name="id" value={account.id} />
          {/* La sync automatica ha il suo interruttore nel pannello: qui si
              ripete lo stato corrente perché il form lo invia sempre. */}
          {account.syncEnabled ? <input type="hidden" name="syncEnabled" value="on" /> : null}
          <Field name="label" label="Nome" defaultValue={account.label} />
          <Field
            name="password"
            label="Nuova password"
            type="password"
            hint="Lascia vuoto per mantenere la password attuale"
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="imapHost" label="Server IMAP" defaultValue={account.imapHost} />
            <Field name="imapPort" label="Porta IMAP" type="number" defaultValue={account.imapPort} />
            <Field name="smtpHost" label="Server SMTP" defaultValue={account.smtpHost} />
            <Field name="smtpPort" label="Porta SMTP" type="number" defaultValue={account.smtpPort} />
          </div>

          <DialogFooter className="items-center gap-3">
            <FormError error={state.error} />
            <Button type="submit" disabled={pending}>
              {pending ? "Salvataggio..." : "Salva"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
