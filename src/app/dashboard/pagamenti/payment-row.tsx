"use client";

import { useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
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
import { TableCell, TableRow } from "@/components/ui/table";
import { statusOptions } from "@/lib/status-badge";
import { ConfirmDeleteButton } from "../_components/confirm-delete-button";
import { useActionToast } from "../_components/use-action-toast";
import { useActionSuccess } from "../_components/use-action-success";
import type { PaymentData } from "@/modules/payments/payment.types";
import {
  archivePaymentAction,
  updatePaymentAction,
  type PaymentState,
} from "./actions";
import { formatEur } from "@/lib/format";

const METHODS = statusOptions("paymentMethod");

function dateInputValue(d: Date | null): string {
  return d ? new Date(d).toISOString().slice(0, 10) : "";
}

export function PaymentRow({
  payment,
  clients,
  dateLabel,
  methodLabel,
  variant = "card",
}: {
  payment: PaymentData;
  clients: { id: string; name: string }[];
  dateLabel: string;
  methodLabel: string;
  variant?: "card" | "table";
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(
    updatePaymentAction,
    {} as PaymentState,
  );
  useActionToast(state);
  const [clientId, setClientId] = useState(payment.clientId);

  useActionSuccess(state, () => setOpen(false));

  const formId = `payment-edit-${payment.id}`;

  const trigger =
    variant === "table" ? (
      <TableRow
        className="cursor-pointer border-border/60 hover:bg-muted/40"
        onClick={() => setOpen(true)}
      >
        <TableCell className="py-3 align-middle tabular-nums whitespace-nowrap text-muted-foreground">
          {dateLabel}
        </TableCell>
        <TableCell className="py-3 align-middle font-medium whitespace-nowrap">
          {payment.clientName ?? "—"}
        </TableCell>
        <TableCell className="py-3 text-right align-middle font-medium tabular-nums whitespace-nowrap">
          {formatEur(payment.amount)}
        </TableCell>
        <TableCell className="py-3 align-middle whitespace-nowrap text-muted-foreground">
          {methodLabel}
        </TableCell>
        <TableCell className="py-3 align-middle whitespace-nowrap text-muted-foreground">
          {payment.receivedAccountName ?? "—"}
        </TableCell>
        <TableCell className="max-w-xs truncate py-3 align-middle text-muted-foreground">
          {payment.notes ?? "—"}
        </TableCell>
      </TableRow>
    ) : (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full flex-col gap-1 rounded-lg border p-3 text-left transition-colors hover:border-foreground/20 hover:bg-muted/50 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="min-w-0 space-y-0.5">
          <div className="font-medium">
            {formatEur(payment.amount)} · {payment.clientName ?? "—"}
          </div>
          <div className="text-sm text-muted-foreground">
            {dateLabel} · {methodLabel}
            {payment.receivedAccountName ? ` · ${payment.receivedAccountName}` : ""}
          </div>
          {payment.notes ? (
            <div className="truncate text-sm text-muted-foreground">
              {payment.notes}
            </div>
          ) : null}
        </div>
      </button>
    );

  return (
    <>
      {trigger}
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Modifica incasso"
        footer={
          <ModalFormFooter
            formId={formId}
            submitLabel="Salva"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state?.error}
            destructiveAction={
              <ConfirmDeleteButton
                id={payment.id}
                action={archivePaymentAction}
                label="Elimina incasso"
                title={`Eliminare l'incasso di ${formatEur(payment.amount)}?`}
                description="L'incasso verrà rimosso. Se collegato a una fattura, l'importo pagato di quella fattura verrà ricalcolato di conseguenza."
                success="Incasso eliminato"
              />
            }
          />
        }
      >
        <form id={formId} action={action} className="space-y-4">
          <input type="hidden" name="id" value={payment.id} />
          <input
            type="hidden"
            name="expectedUpdatedAt"
            value={payment.updatedAt.toISOString()}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor={`pe-client-${payment.id}`}>Cliente *</Label>
              <Combobox
                id={`pe-client-${payment.id}`}
                name="clientId"
                value={clientId}
                onValueChange={setClientId}
                options={clients.map((c) => ({ value: c.id, label: c.name }))}
                searchPlaceholder="Cerca cliente…"
                className="w-full"
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor={`pe-desc-${payment.id}`}>Descrizione</Label>
              <Input
                id={`pe-desc-${payment.id}`}
                name="notes"
                defaultValue={payment.notes ?? ""}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`pe-amount-${payment.id}`}>Importo € *</Label>
              <Input
                id={`pe-amount-${payment.id}`}
                name="amount"
                type="number"
                required
                min="0"
                step="0.01"
                defaultValue={payment.amount}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`pe-method-${payment.id}`}>Metodo</Label>
              <Select
                name="method"
                defaultValue={payment.method}
              >
                <SelectTrigger id={`pe-method-${payment.id}`} className="w-full">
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
              <Label htmlFor={`pe-date-${payment.id}`}>Data</Label>
              <Input
                id={`pe-date-${payment.id}`}
                name="paymentDate"
                type="date"
                defaultValue={dateInputValue(payment.paymentDate)}
              />
            </div>
          </div>

          {payment.receivedAccountName ? (
            <p className="text-sm text-muted-foreground">
              Incassato su{" "}
              <span className="font-medium text-foreground">
                {payment.receivedAccountName}
              </span>
              . Per cambiare conto elimina e ricrea l&apos;incasso.
            </p>
          ) : null}
        </form>
      </ResponsiveModal>
    </>
  );
}
