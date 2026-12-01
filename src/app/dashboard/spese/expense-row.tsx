"use client";

import { useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Badge } from "@/components/ui/badge";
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
import { TableCell, TableRow } from "@/components/ui/table";
import type { ExpenseData } from "@/modules/expenses/expense.types";
import { CategoryDot } from "../_components/category-dot";
import { ConfirmDeleteButton } from "../_components/confirm-delete-button";
import { useActionToast } from "../_components/use-action-toast";
import { useActionSuccess } from "../_components/use-action-success";
import {
  archiveExpenseAction,
  markPaidAction,
  updateExpenseAction,
  type ExpenseState,
} from "./actions";
import { SupplierAutocomplete } from "./supplier-autocomplete";
import { formatEur } from "@/lib/format";

interface Category {
  id: string;
  name: string;
  isActive: boolean;
}

function dateInputValue(d: Date): string {
  return new Date(d).toISOString().slice(0, 10);
}

export function ExpenseRow({
  expense,
  categories,
  suppliers,
  accounts,
  dateLabel,
  categoryLabel,
  categoryColor,
  accountLabel,
  variant = "card",
}: {
  expense: ExpenseData;
  categories: Category[];
  suppliers: string[];
  accounts: { id: string; name: string }[];
  dateLabel: string;
  categoryLabel: string;
  categoryColor: string | null;
  accountLabel: string | null;
  variant?: "card" | "table";
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(
    updateExpenseAction,
    {} as ExpenseState,
  );
  useActionToast(state);

  useActionSuccess(state, () => setOpen(false));

  // Segna pagata: solo per le bozze (es. generate da una spesa ricorrente).
  const [payState, payAction, payPending] = useFormAction(
    markPaidAction,
    {} as ExpenseState,
  );
  useActionToast(payState);
  useActionSuccess(payState, () => setOpen(false));
  const isDraft = expense.status === "draft";

  const formId = `expense-edit-${expense.id}`;

  const trigger =
    variant === "table" ? (
      <TableRow
        className="cursor-pointer border-border/60 hover:bg-muted/40"
        onClick={() => setOpen(true)}
      >
        <TableCell className="py-3 align-middle tabular-nums whitespace-nowrap text-muted-foreground">
          {dateLabel}
        </TableCell>
        <TableCell className="max-w-xs py-3 align-middle font-medium">
          <span className="line-clamp-1">{expense.description}</span>
          {isDraft ? (
            <Badge variant="outline" className="mt-1">
              da pagare
            </Badge>
          ) : null}
        </TableCell>
        <TableCell className="py-3 align-middle whitespace-nowrap text-muted-foreground">
          {expense.supplierName ?? "—"}
        </TableCell>
        <TableCell className="py-3 align-middle whitespace-nowrap text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <CategoryDot color={categoryColor} />
            {categoryLabel}
          </span>
        </TableCell>
        <TableCell className="py-3 text-right align-middle font-medium tabular-nums whitespace-nowrap">
          {formatEur(expense.amount)}
        </TableCell>
      </TableRow>
    ) : (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full flex-col gap-0.5 rounded-lg border p-3 text-left transition-colors hover:border-foreground/20 hover:bg-muted/50"
      >
        <div className="font-medium">
          {formatEur(expense.amount)} · {expense.description}
          {isDraft ? (
            <Badge variant="outline" className="ml-2">
              da pagare
            </Badge>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
          {dateLabel} ·
          <CategoryDot color={categoryColor} />
          {categoryLabel}
        </div>
      </button>
    );

  return (
    <>
      {trigger}
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Modifica spesa"
        footer={
          <ModalFormFooter
            formId={formId}
            submitLabel="Salva"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state?.error}
            destructiveAction={
              <ConfirmDeleteButton
                id={expense.id}
                action={archiveExpenseAction}
                label="Elimina spesa"
                title={`Eliminare la spesa «${expense.description}»?`}
                description={`Verrà eliminata la spesa di ${formatEur(expense.amount)}${accountLabel ? ` pagata da ${accountLabel}` : ""}.`}
                success="Spesa eliminata"
              />
            }
          />
        }
      >
        <form id={formId} action={action} className="space-y-4">
          <input type="hidden" name="id" value={expense.id} />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor={`ee-desc-${expense.id}`}>Descrizione *</Label>
              <Input
                id={`ee-desc-${expense.id}`}
                name="description"
                required
                defaultValue={expense.description}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`ee-amount-${expense.id}`}>Importo € *</Label>
              <Input
                id={`ee-amount-${expense.id}`}
                name="amount"
                type="number"
                required
                min="0"
                step="0.01"
                defaultValue={expense.amount}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`ee-date-${expense.id}`}>Data</Label>
              <Input
                id={`ee-date-${expense.id}`}
                name="expenseDate"
                type="date"
                defaultValue={dateInputValue(expense.expenseDate)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`ee-cat-${expense.id}`}>Categoria</Label>
              <Select
                name="categoryId"
                defaultValue={expense.categoryId ?? ""}
              >
                <SelectTrigger id={`ee-cat-${expense.id}`} className="w-full">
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
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor={`ee-supplier-${expense.id}`}>Fornitore</Label>
              <SupplierAutocomplete
                id={`ee-supplier-${expense.id}`}
                suppliers={suppliers}
                defaultValue={expense.supplierName ?? ""}
                placeholder="Cerca o inserisci un nuovo fornitore…"
              />
            </div>
          </div>

          {accountLabel ? (
            <p className="text-sm text-muted-foreground">
              Pagata da{" "}
              <span className="font-medium text-foreground">{accountLabel}</span>
              . Per cambiare conto elimina e ricrea la spesa.
            </p>
          ) : null}
        </form>

        {isDraft ? (
          <form
            action={payAction}
            className="mt-6 space-y-3 border-t pt-4"
          >
            <input type="hidden" name="id" value={expense.id} />
            <div className="space-y-2">
              <Label htmlFor={`ee-pay-account-${expense.id}`}>
                Segna come pagata dal conto *
              </Label>
              <Select
                name="paidFromAccountId"
                required
                defaultValue={expense.paidFromAccountId ?? ""}
              >
                <SelectTrigger
                  id={`ee-pay-account-${expense.id}`}
                  className="w-full"
                >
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
            <Button writes type="submit" variant="outline" disabled={payPending}>
              {payPending ? "Salvataggio…" : "Segna pagata"}
            </Button>
            {payState?.error ? (
              <p className="text-sm text-destructive">{payState.error}</p>
            ) : null}
          </form>
        ) : null}
      </ResponsiveModal>
    </>
  );
}
