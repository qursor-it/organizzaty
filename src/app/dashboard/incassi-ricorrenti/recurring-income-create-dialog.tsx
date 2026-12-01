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
import { createRecurringIncomeAction, type RecurringIncomeState } from "./actions";

const FREQUENCY_LABELS = statusOptions("frequency");

const FORM_ID = "recurring-income-create-form";

export function RecurringIncomeCreateDialog({
  clients,
}: {
  clients: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState("");
  const [state, action, pending] = useFormAction(
    createRecurringIncomeAction,
    {} as RecurringIncomeState,
  );
  useActionToast(state);

  useActionSuccess(state, () => {
    setOpen(false);
    setClientId("");
  });

  return (
    <>
      <Button writes onClick={() => setOpen(true)}>
        <PlusCircle className="mr-2 h-4 w-4" />
        Nuovo incasso ricorrente
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Nuovo incasso ricorrente"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Aggiungi incasso ricorrente"
            pendingLabel="Salvataggio…"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state?.error}
          />
        }
      >
        <form id={FORM_ID} action={action}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="ri-name">Nome *</Label>
              <Input id="ri-name" name="name" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ri-amount">Importo € *</Label>
              <Input id="ri-amount" name="amount" type="number" required min="0" step="0.01" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ri-freq">Frequenza</Label>
              <Select name="frequency" defaultValue="monthly">
                <SelectTrigger id="ri-freq" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FREQUENCY_LABELS.map((f) => (
                    <SelectItem key={f.value} value={f.value}>
                      {f.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="ri-client">Cliente</Label>
              <Combobox
                id="ri-client"
                name="clientId"
                value={clientId}
                onValueChange={setClientId}
                options={clients.map((c) => ({ value: c.id, label: c.name }))}
                searchPlaceholder="Cerca cliente…"
                className="w-full"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ri-start">Data inizio</Label>
              <Input id="ri-start" name="startDate" type="date" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ri-end">Data fine</Label>
              <Input id="ri-end" name="endDate" type="date" />
            </div>
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
