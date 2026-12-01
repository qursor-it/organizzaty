"use client";

import { cloneElement, isValidElement, useState, type ReactNode } from "react";
import type { FixedCostFrequency } from "@/generated/prisma/client";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { ConfirmDeleteButton } from "@/app/dashboard/_components/confirm-delete-button";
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
import {
  TableCell,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { statusOptions } from "@/lib/status-badge";
import { CategoryDot } from "../_components/category-dot";
import { useActionToast } from "../_components/use-action-toast";
import { useActionSuccess } from "../_components/use-action-success";
import {
  archiveFixedCostAction,
  markFixedCostExpensePaidAction,
  updateFixedCostAction,
  type FixedCostState,
} from "./actions";
import { formatEur } from "@/lib/format";

const FREQUENCIES = statusOptions("frequency");

interface Category {
  id: string;
  name: string;
  color: string | null;
  isActive: boolean;
}

export interface EditableFixedCost {
  id: string;
  name: string;
  description: string | null;
  amount: number;
  frequency: FixedCostFrequency;
  categoryId: string | null;
  categoryLabel: string | null;
  categoryColor: string | null;
  supplierName: string | null;
  startDate: string | null;
  endDate: string | null;
  isActive: boolean;
  autoCreateExpense: boolean;
  paidFromAccountId: string | null;
  accountLabel: string | null;
  notes: string | null;
  frequencyLabel: string;
  nextLabel: string;
  monthlyAmountLabel: string;
  pendingCount: number;
  pendingExpense: { id: string; amount: number; dateLabel: string } | null;
}

function EditDialog({
  cost,
  categories,
  accounts,
  children,
}: {
  cost: EditableFixedCost;
  categories: Category[];
  accounts: { id: string; name: string }[];
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(
    updateFixedCostAction,
    {} as FixedCostState,
  );
  useActionToast(state);

  useActionSuccess(state, () => setOpen(false));

  const formId = `fixed-cost-edit-${cost.id}`;

  // `children` è la TableRow/card costruita dal chiamante: niente DialogTrigger
  // qui, quindi il click per aprire va iniettato a mano (stesso pattern di
  // proposal-dialog.tsx).
  const trigger =
    isValidElement(children)
      ? cloneElement(children as React.ReactElement<{ onClick?: () => void }>, {
          onClick: () => setOpen(true),
        })
      : children;

  return (
    <>
      {trigger}
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Modifica spesa ricorrente"
        footer={
          <ModalFormFooter
            formId={formId}
            submitLabel="Salva modifiche"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state.error}
          />
        }
      >
        <form id={formId} action={action} className="space-y-4">
          <input type="hidden" name="id" value={cost.id} />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor={`fc-name-${cost.id}`}>Nome *</Label>
              <Input
                id={`fc-name-${cost.id}`}
                name="name"
                defaultValue={cost.name}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`fc-amount-${cost.id}`}>Importo EUR *</Label>
              <Input
                id={`fc-amount-${cost.id}`}
                name="amount"
                type="number"
                min="0"
                step="0.01"
                defaultValue={cost.amount}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`fc-frequency-${cost.id}`}>Frequenza</Label>
              <Select name="frequency" defaultValue={cost.frequency}>
                <SelectTrigger id={`fc-frequency-${cost.id}`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FREQUENCIES.map((frequency) => (
                    <SelectItem key={frequency.value} value={frequency.value}>
                      {frequency.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor={`fc-category-${cost.id}`}>Categoria</Label>
              <Select name="categoryId" defaultValue={cost.categoryId ?? ""}>
                <SelectTrigger id={`fc-category-${cost.id}`} className="w-full">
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
              <Label htmlFor={`fc-supplier-${cost.id}`}>Fornitore</Label>
              <Input
                id={`fc-supplier-${cost.id}`}
                name="supplierName"
                defaultValue={cost.supplierName ?? ""}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`fc-start-${cost.id}`}>Data inizio</Label>
              <Input
                id={`fc-start-${cost.id}`}
                name="startDate"
                type="date"
                defaultValue={cost.startDate ?? ""}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`fc-end-${cost.id}`}>Data fine</Label>
              <Input
                id={`fc-end-${cost.id}`}
                name="endDate"
                type="date"
                defaultValue={cost.endDate ?? ""}
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor={`fc-account-${cost.id}`}>Pagata dal conto</Label>
              <Select
                name="paidFromAccountId"
                defaultValue={cost.paidFromAccountId ?? ""}
              >
                <SelectTrigger id={`fc-account-${cost.id}`} className="w-full">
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
              htmlFor={`fc-active-${cost.id}`}
              className="flex items-center gap-3 rounded-md border p-3 text-sm"
            >
              <input
                id={`fc-active-${cost.id}`}
                name="isActive"
                type="checkbox"
                defaultChecked={cost.isActive}
                className="size-4"
              />
              <span className="font-medium">Attiva</span>
            </label>
            <label
              htmlFor={`fc-auto-${cost.id}`}
              className="flex items-center gap-3 rounded-md border p-3 text-sm"
            >
              <input
                id={`fc-auto-${cost.id}`}
                name="autoCreateExpense"
                type="checkbox"
                defaultChecked={cost.autoCreateExpense}
                className="size-4"
              />
              <span className="font-medium">Diventa automaticamente una spesa</span>
            </label>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor={`fc-description-${cost.id}`}>Descrizione</Label>
              <Textarea
                id={`fc-description-${cost.id}`}
                name="description"
                defaultValue={cost.description ?? ""}
                rows={2}
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor={`fc-notes-${cost.id}`}>Note</Label>
              <Textarea
                id={`fc-notes-${cost.id}`}
                name="notes"
                defaultValue={cost.notes ?? ""}
                rows={3}
              />
            </div>
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}

function DeleteButton({ cost }: { cost: EditableFixedCost }) {
  return (
    <div
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <ConfirmDeleteButton
        id={cost.id}
        action={archiveFixedCostAction}
        title={`Eliminare il costo fisso «${cost.name}»?`}
        description={
          cost.autoCreateExpense
            ? "Non verranno più generate automaticamente le spese ricorrenti collegate a questo costo fisso. Le spese già create non vengono toccate."
            : "Il costo fisso verrà eliminato."
        }
        success="Costo fisso eliminato"
      />
    </div>
  );
}

/**
 * Segna come pagata la spesa (draft) generata automaticamente da questo costo
 * fisso: chiede da che conto prelevare i soldi, poi crea il movimento.
 */
function MarkPaidButton({
  cost,
  accounts,
}: {
  cost: EditableFixedCost;
  accounts: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(
    markFixedCostExpensePaidAction,
    {} as FixedCostState,
  );
  useActionToast(state);

  useActionSuccess(state, () => setOpen(false));

  if (!cost.pendingExpense) return null;
  const pending_ = cost.pendingExpense;
  const formId = `fixed-cost-mark-paid-${cost.id}`;

  return (
    <div
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <Button writes type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        Segna pagata
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Segna come pagata"
        className="sm:max-w-sm"
        footer={
          <ModalFormFooter
            formId={formId}
            submitLabel="Conferma pagamento"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state.error}
          />
        }
      >
        <form id={formId} action={action} className="space-y-4">
          <input type="hidden" name="expenseId" value={pending_.id} />
          <p className="text-sm text-muted-foreground">
            Spesa del {pending_.dateLabel} · EUR {pending_.amount.toFixed(2)}
            {cost.pendingCount > 1
              ? ` · +${cost.pendingCount - 1} in attesa`
              : ""}
          </p>
          <div className="space-y-2">
            <Label htmlFor={`fc-pay-account-${cost.id}`}>Da che conto? *</Label>
            <Select
              name="paidFromAccountId"
              required
              defaultValue={cost.paidFromAccountId ?? ""}
            >
              <SelectTrigger id={`fc-pay-account-${cost.id}`} className="w-full">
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
        </form>
      </ResponsiveModal>
    </div>
  );
}

export function FixedCostDesktopRow({
  cost,
  categories,
  accounts,
}: {
  cost: EditableFixedCost;
  categories: Category[];
  accounts: { id: string; name: string }[];
}) {
  return (
    <EditDialog cost={cost} categories={categories} accounts={accounts}>
      <TableRow className="cursor-pointer border-border/60 hover:bg-muted/40">
        <TableCell className="py-3 align-middle font-medium">
          <div>{cost.name}</div>
          {cost.supplierName ? (
            <div className="text-xs text-muted-foreground">
              {cost.supplierName}
            </div>
          ) : null}
        </TableCell>
        <TableCell className="py-3 align-middle text-muted-foreground">
          {cost.categoryLabel ? (
            <span className="inline-flex items-center gap-1.5">
              <CategoryDot color={cost.categoryColor} />
              {cost.categoryLabel}
            </span>
          ) : (
            "—"
          )}
        </TableCell>
        <TableCell className="py-3 align-middle text-muted-foreground">
          {cost.frequencyLabel}
        </TableCell>
        <TableCell className="py-3 align-middle whitespace-nowrap text-muted-foreground">
          {cost.accountLabel ?? "—"}
        </TableCell>
        <TableCell className="py-3 text-right align-middle font-medium tabular-nums">
          {formatEur(cost.amount)}
        </TableCell>
        <TableCell className="py-3 text-right align-middle text-muted-foreground tabular-nums">
          {cost.monthlyAmountLabel}
        </TableCell>
        <TableCell className="py-3 align-middle text-muted-foreground tabular-nums">
          {cost.nextLabel}
        </TableCell>
        <TableCell className="py-3 align-middle">
          {cost.autoCreateExpense ? (
            <Badge variant="secondary">attiva</Badge>
          ) : (
            <Badge variant="outline">no</Badge>
          )}
        </TableCell>
        <TableCell className="py-3 align-middle">
          {cost.isActive ? (
            <Badge variant="secondary">attivo</Badge>
          ) : (
            <Badge variant="outline">inattivo</Badge>
          )}
        </TableCell>
        <TableCell className="py-3 align-middle">
          <div className="flex items-center gap-2">
            <MarkPaidButton cost={cost} accounts={accounts} />
            <DeleteButton cost={cost} />
          </div>
        </TableCell>
      </TableRow>
    </EditDialog>
  );
}

export function FixedCostMobileCard({
  cost,
  categories,
  accounts,
}: {
  cost: EditableFixedCost;
  categories: Category[];
  accounts: { id: string; name: string }[];
}) {
  return (
    <EditDialog cost={cost} categories={categories} accounts={accounts}>
      <div className="flex cursor-pointer flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 font-medium">
            <span>{cost.name}</span>
            {cost.autoCreateExpense ? (
              <Badge variant="secondary">auto</Badge>
            ) : null}
            {!cost.isActive ? <Badge variant="outline">inattivo</Badge> : null}
          </div>
          <div className="text-sm text-muted-foreground">
            EUR {cost.amount.toFixed(2)} / {cost.frequencyLabel} - circa{" "}
            {cost.monthlyAmountLabel}/mese
            {cost.supplierName ? ` - ${cost.supplierName}` : null}
          </div>
          {cost.categoryLabel ? (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <CategoryDot color={cost.categoryColor} />
              {cost.categoryLabel}
            </div>
          ) : null}
          {cost.accountLabel ? (
            <div className="text-xs text-muted-foreground">
              Conto: {cost.accountLabel}
            </div>
          ) : null}
          {cost.nextLabel !== "-" ? (
            <div className="text-xs text-muted-foreground">
              Prossima: {cost.nextLabel}
            </div>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <MarkPaidButton cost={cost} accounts={accounts} />
          <DeleteButton cost={cost} />
        </div>
      </div>
    </EditDialog>
  );
}
