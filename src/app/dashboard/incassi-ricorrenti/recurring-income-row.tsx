"use client";

import { useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Badge } from "@/components/ui/badge";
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
import { Textarea } from "@/components/ui/textarea";
import { statusOptions } from "@/lib/status-badge";
import { ConfirmDeleteButton } from "../_components/confirm-delete-button";
import { useActionToast } from "../_components/use-action-toast";
import { useActionSuccess } from "../_components/use-action-success";
import {
  archiveRecurringIncomeAction,
  updateRecurringIncomeAction,
  type RecurringIncomeState,
} from "./actions";
import { formatEur } from "@/lib/format";

const FREQUENCIES = statusOptions("frequency");

export interface EditableRecurringIncome {
  id: string;
  name: string;
  description: string | null;
  amount: number;
  frequency: string;
  clientId: string | null;
  clientLabel: string | null;
  startDate: string | null;
  endDate: string | null;
  isActive: boolean;
  notes: string | null;
  frequencyLabel: string;
  nextLabel: string;
  monthlyAmountLabel: string;
}

export function RecurringIncomeRow({
  income,
  clients,
  variant = "card",
}: {
  income: EditableRecurringIncome;
  clients: { id: string; name: string }[];
  variant?: "card" | "table";
}) {
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState(income.clientId ?? "");
  const [state, action, pending] = useFormAction(
    updateRecurringIncomeAction,
    {} as RecurringIncomeState,
  );
  useActionToast(state);

  useActionSuccess(state, () => setOpen(false));

  const formId = `recurring-income-edit-${income.id}`;

  const trigger =
    variant === "table" ? (
      <TableRow
        className="cursor-pointer border-border/60 hover:bg-muted/40"
        onClick={() => setOpen(true)}
      >
        <TableCell className="py-3 align-middle font-medium">
          <div>{income.name}</div>
          {income.clientLabel ? (
            <div className="text-xs text-muted-foreground">{income.clientLabel}</div>
          ) : null}
        </TableCell>
        <TableCell className="py-3 align-middle whitespace-nowrap text-muted-foreground">
          {income.frequencyLabel}
        </TableCell>
        <TableCell className="py-3 text-right align-middle font-medium tabular-nums whitespace-nowrap">
          {formatEur(income.amount)}
        </TableCell>
        <TableCell className="py-3 text-right align-middle whitespace-nowrap text-muted-foreground tabular-nums">
          {income.monthlyAmountLabel}
        </TableCell>
        <TableCell className="py-3 align-middle whitespace-nowrap text-muted-foreground">
          {income.nextLabel}
        </TableCell>
        <TableCell className="py-3 align-middle">
          {income.isActive ? (
            <Badge variant="secondary">Attivo</Badge>
          ) : (
            <Badge variant="outline">Inattivo</Badge>
          )}
        </TableCell>
        <TableCell className="py-3 align-middle">
          <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <ConfirmDeleteButton
              id={income.id}
              action={archiveRecurringIncomeAction}
              title={`Eliminare l'incasso ricorrente «${income.name}»?`}
              description="Non verranno più generati incassi futuri per questa ricorrenza. Gli incassi già registrati non vengono toccati."
              success="Incasso ricorrente eliminato"
            />
          </div>
        </TableCell>
      </TableRow>
    ) : (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full flex-col gap-0.5 rounded-lg border p-3 text-left transition-colors hover:border-foreground/20 hover:bg-muted/50"
      >
        <div className="flex flex-wrap items-center gap-2 font-medium">
          <span>{income.name}</span>
          {!income.isActive ? <Badge variant="outline">Inattivo</Badge> : null}
        </div>
        <div className="text-sm text-muted-foreground">
          {formatEur(income.amount)} / {income.frequencyLabel} · ≈ {income.monthlyAmountLabel}/mese
          {income.clientLabel ? ` · ${income.clientLabel}` : null}
        </div>
        {income.nextLabel !== "-" ? (
          <div className="text-xs text-muted-foreground">Prossima: {income.nextLabel}</div>
        ) : null}
      </button>
    );

  return (
    <>
      {trigger}
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Modifica incasso ricorrente"
        footer={
          <ModalFormFooter
            formId={formId}
            submitLabel="Salva"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state?.error}
          />
        }
      >
        <form id={formId} action={action} className="space-y-4">
          <input type="hidden" name="id" value={income.id} />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor={`ri-name-${income.id}`}>Nome *</Label>
              <Input id={`ri-name-${income.id}`} name="name" defaultValue={income.name} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`ri-amount-${income.id}`}>Importo € *</Label>
              <Input
                id={`ri-amount-${income.id}`}
                name="amount"
                type="number"
                min="0"
                step="0.01"
                defaultValue={income.amount}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`ri-freq-${income.id}`}>Frequenza</Label>
              <Select name="frequency" defaultValue={income.frequency}>
                <SelectTrigger id={`ri-freq-${income.id}`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FREQUENCIES.map((f) => (
                    <SelectItem key={f.value} value={f.value}>
                      {f.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor={`ri-client-${income.id}`}>Cliente</Label>
              <Combobox
                id={`ri-client-${income.id}`}
                name="clientId"
                value={clientId}
                onValueChange={setClientId}
                options={clients.map((c) => ({ value: c.id, label: c.name }))}
                searchPlaceholder="Cerca cliente…"
                className="w-full"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`ri-start-${income.id}`}>Data inizio</Label>
              <Input
                id={`ri-start-${income.id}`}
                name="startDate"
                type="date"
                defaultValue={income.startDate ?? ""}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`ri-end-${income.id}`}>Data fine</Label>
              <Input
                id={`ri-end-${income.id}`}
                name="endDate"
                type="date"
                defaultValue={income.endDate ?? ""}
              />
            </div>
            <label
              htmlFor={`ri-active-${income.id}`}
              className="flex items-center gap-3 rounded-md border p-3 text-sm sm:col-span-2"
            >
              <input
                id={`ri-active-${income.id}`}
                name="isActive"
                type="checkbox"
                defaultChecked={income.isActive}
                className="size-4"
              />
              <span className="font-medium">Attivo</span>
            </label>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor={`ri-description-${income.id}`}>Descrizione</Label>
              <Textarea
                id={`ri-description-${income.id}`}
                name="description"
                defaultValue={income.description ?? ""}
                rows={2}
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor={`ri-notes-${income.id}`}>Note</Label>
              <Textarea
                id={`ri-notes-${income.id}`}
                name="notes"
                defaultValue={income.notes ?? ""}
                rows={2}
              />
            </div>
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
