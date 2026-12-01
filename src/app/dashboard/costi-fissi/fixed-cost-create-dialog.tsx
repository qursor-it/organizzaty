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
import { createFixedCostAction, type FixedCostState } from "./actions";

const FREQUENCY_LABELS = statusOptions("frequency");

const FORM_ID = "fixed-cost-create-form";

interface Category {
  id: string;
  name: string;
  color: string | null;
  isActive: boolean;
}

export function FixedCostCreateDialog({
  categories,
  accounts,
}: {
  categories: Category[];
  accounts: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(
    createFixedCostAction,
    {} as FixedCostState,
  );
  useActionToast(state);

  useActionSuccess(state, () => setOpen(false));

  return (
    <>
      <Button writes onClick={() => setOpen(true)}>
        <PlusCircle className="mr-2 h-4 w-4" />
        Nuova spesa ricorrente
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Nuova spesa ricorrente"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Aggiungi spesa ricorrente"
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
              <Label htmlFor="fc-name">Nome *</Label>
              <Input id="fc-name" name="name" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fc-amount">Importo € *</Label>
              <Input id="fc-amount" name="amount" type="number" required min="0" step="0.01" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fc-freq">Frequenza</Label>
              <Select name="frequency" defaultValue="monthly">
                <SelectTrigger id="fc-freq" className="w-full">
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
              <Label htmlFor="fc-category">Categoria</Label>
              <Select name="categoryId" defaultValue="">
                <SelectTrigger id="fc-category" className="w-full">
                  <SelectValue placeholder="Nessuna" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">Nessuna</SelectItem>
                  {categories.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                      {c.isActive ? "" : " (inattiva)"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="fc-supplier">Fornitore</Label>
              <Input id="fc-supplier" name="supplierName" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fc-start">Data inizio</Label>
              <Input id="fc-start" name="startDate" type="date" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fc-end">Data fine</Label>
              <Input id="fc-end" name="endDate" type="date" />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="fc-account">Pagata dal conto</Label>
              <Select name="paidFromAccountId" defaultValue="">
                <SelectTrigger id="fc-account" className="w-full">
                  <SelectValue placeholder="Nessuno" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">Nessuno</SelectItem>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Obbligatorio se la spesa diventa automatica: le scadenze nascono già pagate da questo conto.
              </p>
            </div>
            <label
              htmlFor="fc-auto"
              className="sm:col-span-2 flex items-start gap-3 rounded-md border p-3 text-sm"
            >
              <input
                id="fc-auto"
                name="autoCreateExpense"
                type="checkbox"
                className="mt-0.5 size-4"
              />
              <span>
                <span className="font-medium">Diventa automaticamente una spesa</span>
              </span>
            </label>
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
