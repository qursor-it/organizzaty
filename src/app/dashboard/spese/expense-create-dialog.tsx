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
import { useActionToast } from "../_components/use-action-toast";
import { useActionSuccess } from "../_components/use-action-success";
import { createExpenseAction, type ExpenseState } from "./actions";
import { SupplierAutocomplete } from "./supplier-autocomplete";

interface Category {
  id: string;
  name: string;
  color: string | null;
  isActive: boolean;
}

const FORM_ID = "expense-create-form";

export function ExpenseCreateDialog({
  categories,
  accounts,
  suppliers,
  defaultDate,
  fixedProjectId,
  fixedClientId,
  open: controlledOpen,
  onOpenChange,
}: {
  categories: Category[];
  accounts: { id: string; name: string }[];
  suppliers: string[];
  defaultDate: string;
  /** Progetto deciso dal contesto (azione rapida della pagina progetto):
   * viaggia come hidden input, nessun picker in più. */
  fixedProjectId?: string;
  /** Cliente deciso dal contesto (azione rapida della pagina progetto): il
   * dialog non ha ancora un picker cliente, quindi viaggia solo come hidden
   * input quando valorizzato. */
  fixedClientId?: string;
  /**
   * Modalità controllata: chi passa `open` apre il dialog da un proprio
   * bottone (azioni rapide della pagina progetto) e quello «Nuova spesa» non
   * compare.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const controlled = controlledOpen !== undefined;
  const open = controlled ? controlledOpen : ownOpen;
  const setOpen = controlled ? (v: boolean) => onOpenChange?.(v) : setOwnOpen;
  const [state, action, pending] = useFormAction(
    createExpenseAction,
    {} as ExpenseState,
  );
  useActionToast(state);

  useActionSuccess(state, () => setOpen(false));

  return (
    <>
      {controlled ? null : (
        <Button writes onClick={() => setOpen(true)}>
          <PlusCircle className="mr-2 h-4 w-4" />
          Nuova spesa
        </Button>
      )}
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Registra spesa"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Registra spesa"
            pendingLabel="Registrazione…"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state?.error}
          />
        }
      >
        <form id={FORM_ID} action={action}>
          {fixedProjectId ? (
            <input type="hidden" name="projectId" value={fixedProjectId} />
          ) : null}
          {fixedClientId ? (
            <input type="hidden" name="clientId" value={fixedClientId} />
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="exp-desc">Descrizione *</Label>
              <Input id="exp-desc" name="description" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="exp-amount">Importo € *</Label>
              <Input id="exp-amount" name="amount" type="number" required min="0" step="0.01" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="exp-date">Data *</Label>
              <Input
                id="exp-date"
                name="expenseDate"
                type="date"
                required
                defaultValue={defaultDate}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="exp-category">Categoria</Label>
              <Select name="categoryId" defaultValue="">
                <SelectTrigger id="exp-category" className="w-full">
                  <SelectValue placeholder="Nessuna" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">Nessuna</SelectItem>
                  {categories
                    .filter((c) => c.isActive)
                    .map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="exp-account">Pagata dal conto *</Label>
              <Select name="paidFromAccountId" required defaultValue="">
                <SelectTrigger id="exp-account" className="w-full">
                  <SelectValue placeholder="Seleziona…" />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="exp-supplier">Fornitore</Label>
              <SupplierAutocomplete
                id="exp-supplier"
                suppliers={suppliers}
                placeholder="Cerca o inserisci un nuovo fornitore…"
              />
            </div>
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
