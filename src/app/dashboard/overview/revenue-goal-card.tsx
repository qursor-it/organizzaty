"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import { useActionToast } from "../_components/use-action-toast";
import { useActionSuccess } from "../_components/use-action-success";
import { updateRevenueGoalAction, type RevenueGoalState } from "./actions";
import { formatMoney } from "@/lib/money";
import { TONE_DOT_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";

const FORM_ID = "revenue-goal-form";

function EditGoalDialog({
  goalAmount,
  goalDeadlineInput,
}: {
  goalAmount: number | null;
  goalDeadlineInput: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(
    updateRevenueGoalAction,
    {} as RevenueGoalState,
  );
  useActionToast(state);

  useActionSuccess(state, () => setOpen(false));

  return (
    <>
      <Button writes type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Pencil className="mr-2 h-4 w-4" />
        {goalAmount ? "Modifica obiettivo" : "Imposta obiettivo"}
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Obiettivo di fatturato"
        className="sm:max-w-sm"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Salva"
            pendingLabel="Salvataggio…"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state.error}
          />
        }
      >
        <form id={FORM_ID} action={action} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="rg-amount">Obiettivo EUR *</Label>
            <Input
              id="rg-amount"
              name="amount"
              type="number"
              min="0"
              step="0.01"
              defaultValue={goalAmount ?? ""}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="rg-deadline">Scadenza</Label>
            <Input
              id="rg-deadline"
              name="deadline"
              type="date"
              defaultValue={goalDeadlineInput ?? ""}
            />
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}

/**
 * Obiettivo di fatturato: barra a due colori — verde il fatturato reale
 * (fatture emesse/pagate), giallo il da fatturare (preventivi accettati non
 * ancora fatturati). "Raggiunto"/"mancano" contano solo il fatturato reale:
 * il da fatturare è un'indicazione, non una promessa.
 */
export function RevenueGoalCard({
  current,
  potential,
  goalAmount,
  goalDeadlineInput,
  deadlineLabel,
  daysRemaining,
  canEdit,
}: {
  current: number;
  potential: number;
  goalAmount: number | null;
  goalDeadlineInput: string | null;
  deadlineLabel: string | null;
  daysRemaining: number | null;
  canEdit: boolean;
}) {
  const hasGoal = goalAmount !== null && goalAmount > 0;
  const pct = hasGoal ? Math.min(100, (current / goalAmount) * 100) : 0;
  const potentialPct = hasGoal ? Math.min(100 - pct, (potential / goalAmount) * 100) : 0;
  const reached = hasGoal && current >= goalAmount;
  const remaining = hasGoal ? Math.max(0, goalAmount - current) : 0;
  const overdue = daysRemaining !== null && daysRemaining < 0;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
        <CardTitle className="text-base">Obiettivo di fatturato</CardTitle>
        {canEdit ? (
          <EditGoalDialog goalAmount={goalAmount} goalDeadlineInput={goalDeadlineInput} />
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        {hasGoal ? (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-2xl font-medium tabular-nums">{formatMoney(current)}</span>
              <span className="text-sm text-muted-foreground">
                su {formatMoney(goalAmount)} · {pct.toFixed(0)}%
              </span>
            </div>
            <div className="flex h-3 overflow-hidden rounded-full bg-muted">
              <div
                className={cn("h-full transition-[width]", TONE_DOT_CLASS.success)}
                style={{ width: `${pct}%` }}
              />
              <div
                className={cn("h-full transition-[width]", TONE_DOT_CLASS.warning)}
                style={{ width: `${potentialPct}%` }}
              />
            </div>
            {potential > 0 ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <span className={cn("h-2 w-2 rounded-full", TONE_DOT_CLASS.success)} />
                  Fatturato {formatMoney(current)}
                </span>
                <span className="flex items-center gap-1.5">
                  <span className={cn("h-2 w-2 rounded-full", TONE_DOT_CLASS.warning)} />
                  Da fatturare {formatMoney(potential)}
                </span>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm text-muted-foreground">
              <span>{reached ? "Obiettivo raggiunto" : `Mancano ${formatMoney(remaining)}`}</span>
              {deadlineLabel ? (
                <span className={overdue ? "font-medium text-destructive" : ""}>
                  {overdue
                    ? `Scaduto da ${Math.abs(daysRemaining!)} giorni (${deadlineLabel})`
                    : `${daysRemaining} giorni alla scadenza (${deadlineLabel})`}
                </span>
              ) : null}
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            {canEdit
              ? "Nessun obiettivo impostato."
              : "Nessun obiettivo impostato. Solo owner/admin può impostarne uno."}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
